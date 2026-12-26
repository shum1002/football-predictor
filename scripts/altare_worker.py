#!/usr/bin/env python3
"""
Altare 无状态容器单进程常驻引擎 (scripts/altare_worker.py)
==========================================================
专为 Altare 免费容器（4GB RAM / 125% CPU / 无 systemd / 无 Docker / 可能清盘）设计：
  1. 单进程纯标准库调度（零额外依赖），异常隔离不崩盘；
  2. 本地 SQLite (WAL) 每 3 分钟沉淀高频盘口流，实时计算赔率变动速率 (Steam) 写入 aether_odds_steam.json；
  3. 事件驱动检测开赛前 45–55 分钟首发窗口，自动触发 AETHER-Foot T2 临场重算；
  4. 每 30 分钟自动将最新预测与回测报告安全回推 GitHub（防 Altare 清盘丢数据，严禁硬编码 Token）；
  5. 内置轻量 HTTP 接口（/health 与 /api/predictions，带 CORS），可直接对接前端或健康监控。

容器启动命令（填入 Altare 面板 Startup Command 或终端直接运行）：
  pip install -q numpy scipy lightgbm && python3 scripts/altare_worker.py --repo-dir .

环境变量（可选，在容器面板 Environment 中配置，切勿写进代码）：
  GITHUB_TOKEN        用于自动 git push 的 Fine-Grained PAT（不配则仅本地运行不推送）
  GIT_BRANCH          推送分支，默认 main
  PORT                内置 HTTP 接口端口，默认 8080（设 0 关闭）
  ODDS_INTERVAL_SEC   高频盘口采样间隔（秒），默认 180（3分钟）
  PRED_INTERVAL_SEC   常规预测刷新间隔（秒），默认 1200（20分钟）
  PUSH_INTERVAL_SEC   回推 GitHub 间隔（秒），默认 1800（30分钟）

入库审计修正（v213，2026-12-26）：
  - 盘口采样/Steam/T2 触发改用 pool|salesDate|code 复合键（竞足与北单同 code、
    跨销售日同 code 不再串场），采样覆盖 upcomingDays 未来销售日场次；
  - 已完赛判定修正：竞足 score 字段是比分赔率 dict、北单 score 才是赛果字符串，
    原 `if m.get("score")` 会把全部竞足场次误跳过，现仅字符串比分视为完赛；
  - 北单无 spf 字段，采样改用 rqspfSp（让球参考SP，缺失时 rqspfAvg 兜底），
    Steam 输出标注 oddsKind 区分胜平负/让球口径；
  - GITHUB_TOKEN 不再拼进 push URL（避免出现在进程参数/git 记录），
    改 GIT_ASKPASS 临时脚本从环境变量读取，日志脱敏保留；
  - git pull --rebase 冲突时自动 abort 不留半截状态；回推文件加
    aether_odds_steam.json，aether_local.db* 已入 .gitignore 绝不入库。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Set, Tuple

CST = timezone(timedelta(hours=8))
STOP_EVENT = threading.Event()

STATE: Dict[str, Any] = {
    "started_at": datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST"),
    "last_odds_ts": None,
    "last_pred_ts": None,
    "last_backtest_date": None,
    "last_push_ts": None,
    "t2_triggered_count": 0,
    "last_error": None,
}


def log(msg: str) -> None:
    now = datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{now}] {msg}", flush=True)


def match_key(pool: str, sales_date: str, code: str) -> str:
    """复合键：竞足/北单同 code、跨销售日同 code 互不串场。"""
    return f"{pool}|{sales_date or ''}|{code}"


def is_finished(m: Dict[str, Any]) -> bool:
    """竞足 score 是比分赔率 dict（非完赛标志）；北单 score 为赛果字符串。
    仅当 score 是形如 '2:1' 的字符串时视为已完赛。"""
    s = m.get("score")
    return isinstance(s, str) and ":" in s


def iter_matches(mj: Dict[str, Any]) -> Iterator[Tuple[str, str, Dict[str, Any]]]:
    """遍历 (pool, salesDate, match)：当前销售日 + upcomingDays + 北单。"""
    top_date = str(mj.get("salesDate") or "")
    for m in (mj.get("matches") or []):
        yield "jingcai", str(m.get("salesDate") or top_date), m
    for day in (mj.get("upcomingDays") or []):
        day_date = str(day.get("salesDate") or "")
        for m in (day.get("matches") or []):
            yield "jingcai", str(m.get("salesDate") or day_date), m
    for m in (mj.get("beidan") or []):
        yield "beidan", str(m.get("salesDate") or top_date), m


def match_odds(pool: str, m: Dict[str, Any]) -> Tuple[Optional[List[float]], str]:
    """竞足取胜平负 spf；北单无 spf，取让球参考SP rqspfSp（rqspfAvg 兜底）。
    返回 (三元赔率或 None, 口径标注)。"""
    if pool == "beidan":
        for field, kind in (("rqspfSp", "rqspfSp"), ("rqspfAvg", "rqspfAvg")):
            v = m.get(field)
            if isinstance(v, list) and len(v) >= 3:
                try:
                    return [float(v[0]), float(v[1]), float(v[2])], kind
                except (TypeError, ValueError):
                    continue
        return None, ""
    v = m.get("spf")
    if isinstance(v, list) and len(v) >= 3:
        try:
            return [float(v[0]), float(v[1]), float(v[2])], "spf"
        except (TypeError, ValueError):
            return None, ""
    return None, ""


# =============================================================================
# 1. 本地 SQLite (WAL) 高频盘口时序库
# =============================================================================

def init_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS odds_ticks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            pool TEXT NOT NULL,
            sales_date TEXT NOT NULL DEFAULT '',
            mkey TEXT NOT NULL DEFAULT '',
            code TEXT NOT NULL,
            home TEXT NOT NULL,
            away TEXT NOT NULL,
            odds_kind TEXT NOT NULL DEFAULT 'spf',
            sp_h REAL,
            sp_d REAL,
            sp_a REAL
        )
        """
    )
    # 旧库迁移：补 sales_date/mkey/odds_kind 列（老行 mkey 为空，不参与 Steam）
    cols = {r[1] for r in conn.execute("PRAGMA table_info(odds_ticks)").fetchall()}
    for col, ddl in (
        ("sales_date", "ALTER TABLE odds_ticks ADD COLUMN sales_date TEXT NOT NULL DEFAULT ''"),
        ("mkey", "ALTER TABLE odds_ticks ADD COLUMN mkey TEXT NOT NULL DEFAULT ''"),
        ("odds_kind", "ALTER TABLE odds_ticks ADD COLUMN odds_kind TEXT NOT NULL DEFAULT 'spf'"),
    ):
        if col not in cols:
            conn.execute(ddl)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_ticks_mkey_ts ON odds_ticks(mkey, ts);")
    conn.commit()
    return conn


def _inv_probs(sp_h: float, sp_d: float, sp_a: float) -> Optional[List[float]]:
    if not (sp_h > 1.01 and sp_d > 1.01 and sp_a > 1.01):
        return None
    inv = [1.0 / sp_h, 1.0 / sp_d, 1.0 / sp_a]
    s = sum(inv)
    return [x / s for x in inv] if s > 0 else None


def collect_odds_snapshot(repo: Path, conn: sqlite3.Connection) -> int:
    """读取当前 matches.json 赔率并写入本地 SQLite，同时计算最近 60 分钟赔率变动速度 (Steam)"""
    mj_path = repo / "matches.json"
    if not mj_path.exists():
        return 0
    try:
        mj = json.loads(mj_path.read_text(encoding="utf-8"))
    except Exception as e:
        log(f"[ODDS] 读取 matches.json 失败: {e}")
        return 0

    now_ts = int(time.time())
    rows = []
    for pool, sales_date, m in iter_matches(mj):
        if is_finished(m):
            continue
        odds, kind = match_odds(pool, m)
        if not odds or any(o <= 1.01 for o in odds):
            continue
        code = str(m.get("code") or "")
        if not code:
            continue
        rows.append((
            now_ts, pool, sales_date, match_key(pool, sales_date, code), code,
            str(m.get("home") or ""), str(m.get("away") or ""), kind,
            odds[0], odds[1], odds[2],
        ))

    if rows:
        conn.executemany(
            "INSERT INTO odds_ticks (ts, pool, sales_date, mkey, code, home, away, odds_kind, sp_h, sp_d, sp_a)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            rows,
        )
        # 仅保留近 7 天高频记录，控制磁盘占用 < 50MB
        conn.execute("DELETE FROM odds_ticks WHERE ts < ?", (now_ts - 7 * 86400,))
        conn.commit()

    # 计算每场近 60 分钟与首条记录的隐含概率变化 (Steam)，按复合键分组防串场
    steam_out: Dict[str, Any] = {}
    cur = conn.execute(
        """
        SELECT mkey, pool, sales_date, code, home, away, odds_kind, ts, sp_h, sp_d, sp_a
        FROM odds_ticks
        WHERE ts >= ? AND mkey != ''
        ORDER BY mkey, ts ASC
        """,
        (now_ts - 3600,),
    )
    by_key: Dict[str, List[Any]] = {}
    for row in cur.fetchall():
        by_key.setdefault(row[0], []).append(row)

    for mkey, seq in by_key.items():
        if len(seq) < 2:
            continue
        # 口径变化（如北单 rqspfSp 缺失切到 rqspfAvg）时只用最后一段同口径序列
        last_kind = seq[-1][6]
        seq = [r for r in seq if r[6] == last_kind]
        if len(seq) < 2:
            continue
        p0 = _inv_probs(seq[0][8], seq[0][9], seq[0][10])
        p1 = _inv_probs(seq[-1][8], seq[-1][9], seq[-1][10])
        if not p0 or not p1:
            continue
        delta = [round((p1[i] - p0[i]) * 100, 2) for i in range(3)]
        dt_min = max(1.0, (seq[-1][7] - seq[0][7]) / 60.0)
        max_abs = max(abs(x) for x in delta)
        steam_out[mkey] = {
            "pool": seq[-1][1],
            "salesDate": seq[-1][2],
            "code": seq[-1][3],
            "home": seq[-1][4],
            "away": seq[-1][5],
            "oddsKind": last_kind,
            "window_min": round(dt_min, 1),
            "delta_pp": delta,
            "velocity_pp_per_hr": round(max_abs / (dt_min / 60.0), 2),
            "samples": len(seq),
        }

    (repo / "aether_odds_steam.json").write_text(
        json.dumps(
            {
                "updatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST"),
                "activeTracked": len(rows),
                "steam": steam_out,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    STATE["last_odds_ts"] = datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST")
    return len(rows)


# =============================================================================
# 2. 赛前 50 分钟首发窗口精准探测 + 触发 AETHER-Foot 引擎
# =============================================================================

def parse_kickoff_cst(kickoff_str: str) -> Optional[float]:
    """解析 matches.json 中的北京时间开球时间（如 '12-26 20:30' 或 '2026-12-26 20:30'）"""
    if not kickoff_str:
        return None
    s = str(kickoff_str).strip()
    now = datetime.now(CST)
    m_full = re.search(r"(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})", s)
    if m_full:
        y, mo, d, hh, mm = map(int, m_full.groups())
        return datetime(y, mo, d, hh, mm, tzinfo=CST).timestamp()
    m_short = re.search(r"(\d{2})-(\d{2})\s+(\d{2}):(\d{2})", s)
    if m_short:
        mo, d, hh, mm = map(int, m_short.groups())
        y = now.year
        # 处理跨年边界（如 12 月底看 1 月初）
        if now.month == 12 and mo == 1:
            y += 1
        elif now.month == 1 and mo == 12:
            y -= 1
        return datetime(y, mo, d, hh, mm, tzinfo=CST).timestamp()
    return None


def detect_t2_lineup_window(repo: Path, triggered: Set[str]) -> List[str]:
    """检查是否有比赛进入赛前 45–55 分钟首发公布窗口（triggered 存复合键）"""
    mj_path = repo / "matches.json"
    if not mj_path.exists():
        return []
    try:
        mj = json.loads(mj_path.read_text(encoding="utf-8"))
    except Exception:
        return []

    now_ts = time.time()
    hits = []
    for pool, sales_date, m in iter_matches(mj):
        if is_finished(m):
            continue
        code = str(m.get("code") or "")
        if not code:
            continue
        mkey = match_key(pool, sales_date, code)
        if mkey in triggered:
            continue
        ko_ts = parse_kickoff_cst(m.get("kickoff") or "")
        if ko_ts is None:
            continue
        mins_left = (ko_ts - now_ts) / 60.0
        if 42.0 <= mins_left <= 58.0:
            hits.append(mkey)
            triggered.add(mkey)
    return hits


def run_aether_engine(repo: Path, model_script: Path, do_backtest: bool = False) -> bool:
    cmd = [
        sys.executable,
        str(model_script),
        "--repo-dir",
        str(repo),
        "--predict-today",
        "--out",
        "aether_predictions.json",
        "--report-out",
        "aether_arena_report.json",
    ]
    if do_backtest:
        cmd.append("--backtest")

    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "").strip()[-400:]
            STATE["last_error"] = f"aether_engine exit={proc.returncode}: {err}"
            log(f"[AETHER] 运行失败: {STATE['last_error']}")
            return False
        STATE["last_pred_ts"] = datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST")
        if do_backtest:
            STATE["last_backtest_date"] = datetime.now(CST).strftime("%Y-%m-%d")
        log(f"[AETHER] 预测刷新成功 (backtest={do_backtest})")
        return True
    except Exception as e:
        STATE["last_error"] = str(e)
        log(f"[AETHER] 异常: {e}")
        return False


# =============================================================================
# 3. 安全回推 GitHub（防 Altare 清盘，绝不硬编码密钥）
# =============================================================================

def _make_askpass() -> Optional[str]:
    """生成 GIT_ASKPASS 临时脚本：token 只从环境变量读，不进 URL/进程参数/仓库。
    返回脚本路径，调用方负责删除。"""
    fd, path = tempfile.mkstemp(prefix="aether-askpass-", suffix=".sh")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(
            "#!/bin/sh\n"
            "case \"$1\" in\n"
            "  *Username*) echo \"x-access-token\" ;;\n"
            "  *) echo \"$GITHUB_TOKEN\" ;;\n"
            "esac\n"
        )
    os.chmod(path, 0o700)
    return path


def sync_to_github(repo: Path, branch: str = "main", dry_run: bool = False) -> bool:
    if dry_run or not (repo / ".git").exists():
        return False

    token = os.environ.get("GITHUB_TOKEN", "").strip()
    files_to_add = [
        f for f in (
            "aether_predictions.json",
            "aether_arena_report.json",
            "aether_meta_weights.json",
            "aether_odds_steam.json",
        ) if (repo / f).exists()
    ]
    if not files_to_add:
        return False

    askpass_path: Optional[str] = None

    def git(*args: str) -> subprocess.CompletedProcess:
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"
        if askpass_path:
            env["GIT_ASKPASS"] = askpass_path
        return subprocess.run(["git", *args], cwd=str(repo), capture_output=True, text=True, env=env, timeout=60)

    def scrub(text: str) -> str:
        # 脱敏：万一 git 输出带凭证，一律抹掉再进日志
        text = re.sub(r"x-access-token:[^@\s]+@", "x-access-token:***@", text or "")
        if token:
            text = text.replace(token, "***")
        return text.strip()[-300:]

    try:
        # 上轮若留下半截 rebase，先 abort 恢复干净状态
        if (repo / ".git" / "rebase-merge").exists() or (repo / ".git" / "rebase-apply").exists():
            git("rebase", "--abort")
            log("[GIT] 检测到残留 rebase 状态，已 abort")

        git("config", "user.name", "aether-altare-bot")
        git("config", "user.email", "aether-bot@users.noreply.github.com")
        # 只 add 点名文件；aether_local.db* 在 .gitignore 内，绝不入库
        add = git("add", "--", *files_to_add)
        if add.returncode != 0:
            STATE["last_error"] = f"git add failed: {scrub(add.stderr)}"
            log(f"[GIT] {STATE['last_error']}")
            return False
        diff = git("diff", "--cached", "--quiet")
        if diff.returncode == 0:
            log("[GIT] 无新变更，跳过推送")
            return True

        commit = git("commit", "-m", f"chore(aether): altare sync {datetime.now(CST).strftime('%m-%d %H:%M')}")
        if commit.returncode != 0:
            STATE["last_error"] = f"git commit failed: {scrub(commit.stderr or commit.stdout)}"
            log(f"[GIT] {STATE['last_error']}")
            return False

        # 推送目标：有 token 走 HTTPS + askpass（URL 不含 token）；无 token 走 origin
        if token:
            origin = git("remote", "get-url", "origin").stdout.strip()
            m = re.search(r"github\.com[:/]([^/]+/[^/.]+?)(?:\.git)?$", origin)
            if m:
                remote = f"https://github.com/{m.group(1)}.git"
                askpass_path = _make_askpass()
            else:
                remote = "origin"
        else:
            remote = "origin"

        pull = git("pull", "--rebase", remote, branch)
        if pull.returncode != 0:
            git("rebase", "--abort")  # 冲突不留半截状态，本地提交保留待下轮重试
            STATE["last_error"] = f"git pull --rebase failed (aborted): {scrub(pull.stderr or pull.stdout)}"
            log(f"[GIT] {STATE['last_error']}")
            return False

        res = git("push", remote, f"HEAD:{branch}")
        if res.returncode == 0:
            STATE["last_push_ts"] = datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST")
            log("[GIT] 已安全回推 GitHub")
            return True
        STATE["last_error"] = f"git push failed: {scrub(res.stderr)}"
        log(f"[GIT] {STATE['last_error']}")
        return False
    except Exception as e:
        STATE["last_error"] = scrub(str(e))
        log(f"[GIT] 异常: {STATE['last_error']}")
        return False
    finally:
        if askpass_path:
            try:
                os.unlink(askpass_path)
            except OSError:
                pass


# =============================================================================
# 4. 轻量内置 HTTP 接口（/health 与 /api/predictions，带 CORS）
# 固定路由只读仓库内三个 JSON，无用户输入拼路径，不存在路径穿越。
# =============================================================================

def start_http_server(repo: Path, port: int) -> Optional[ThreadingHTTPServer]:
    if port <= 0:
        return None

    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, data: Any) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path == "/health":
                self._send_json(200, {"status": "ok", **STATE})
            elif path == "/api/predictions":
                fp = repo / "aether_predictions.json"
                if fp.exists():
                    self._send_json(200, json.loads(fp.read_text(encoding="utf-8")))
                else:
                    self._send_json(404, {"error": "aether_predictions.json not ready"})
            elif path == "/api/arena":
                fp = repo / "aether_arena_report.json"
                if fp.exists():
                    self._send_json(200, json.loads(fp.read_text(encoding="utf-8")))
                else:
                    self._send_json(404, {"error": "aether_arena_report.json not ready"})
            else:
                self._send_json(404, {"error": "not found", "endpoints": ["/health", "/api/predictions", "/api/arena"]})

        def log_message(self, fmt: str, *args: Any) -> None:
            return  # 静默访问日志，防止刷屏

    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    log(f"[HTTP] 轻量接口已启动：http://0.0.0.0:{port} (/health, /api/predictions, /api/arena)")
    return srv


# =============================================================================
# 主循环（单进程常驻，零 systemd）
# =============================================================================

def main() -> None:
    parser = argparse.ArgumentParser(description="Altare 单进程常驻预测与盘口调度引擎")
    parser.add_argument("--repo-dir", default=".", help="football-predictor 仓库根目录")
    parser.add_argument("--model-script", default="", help="aether_foot_model.py 路径（默认自动寻找）")
    parser.add_argument("--once", action="store_true", help="仅执行一轮采集与预测后退出（用于自检）")
    parser.add_argument("--no-git", action="store_true", help="禁用 git push 回推")
    args = parser.parse_args()

    repo = Path(args.repo_dir).resolve()
    model_script = Path(args.model_script) if args.model_script else (repo / "scripts" / "aether_foot_model.py")
    if not model_script.exists():
        alt = Path(__file__).resolve().parent / "aether_foot_model.py"
        if alt.exists():
            model_script = alt
    if not model_script.exists():
        log(f"[FATAL] 找不到 aether_foot_model.py（已查 {model_script}）")
        sys.exit(1)

    odds_interval = int(os.environ.get("ODDS_INTERVAL_SEC", "180"))
    pred_interval = int(os.environ.get("PRED_INTERVAL_SEC", "1200"))
    push_interval = int(os.environ.get("PUSH_INTERVAL_SEC", "1800"))
    port = int(os.environ.get("PORT", "8080"))
    branch = os.environ.get("GIT_BRANCH", "main")

    def handle_sig(signum: int, _frame: Any) -> None:
        log(f"[SYS] 收到退出信号 ({signum})，正在安全停止...")
        STOP_EVENT.set()

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    conn = init_db(repo / "aether_local.db")
    srv = None if args.once else start_http_server(repo, port)

    log(f"[BOOT] Altare Worker 启动 | repo={repo} | odds={odds_interval}s | pred={pred_interval}s | push={push_interval}s")

    if args.once:
        n_od = collect_odds_snapshot(repo, conn)
        log(f"[ONCE] 盘口采样写入 {n_od} 场")
        ok = run_aether_engine(repo, model_script, do_backtest=True)
        if ok and not args.no_git:
            sync_to_github(repo, branch=branch)
        conn.close()
        sys.exit(0 if ok else 1)

    last_odds = 0.0
    last_pred = 0.0
    last_push = 0.0
    t2_triggered: Set[str] = set()

    while not STOP_EVENT.is_set():
        now = time.time()
        today_str = datetime.now(CST).strftime("%Y-%m-%d")

        # 1. 高频盘口采样（每 3 分钟）
        if now - last_odds >= odds_interval:
            try:
                n_od = collect_odds_snapshot(repo, conn)
                log(f"[ODDS] 高频采样完成：{n_od} 场已入 SQLite")
            except Exception as e:
                STATE["last_error"] = str(e)
                log(f"[ODDS] 采样异常: {e}")
            last_odds = now

        # 2. 赛前 50 分钟首发窗口精准触发 T2 重算
        t2_hits = detect_t2_lineup_window(repo, t2_triggered)
        need_daily_bt = (STATE["last_backtest_date"] != today_str) and (datetime.now(CST).hour >= 4 or STATE["last_backtest_date"] is None)

        if t2_hits or (now - last_pred >= pred_interval) or need_daily_bt:
            if t2_hits:
                STATE["t2_triggered_count"] += len(t2_hits)
                log(f"[T2] 检测到 {len(t2_hits)} 场比赛进入赛前 50 分钟首发窗口: {t2_hits[:5]}")
            run_aether_engine(repo, model_script, do_backtest=need_daily_bt)
            last_pred = now
            # 若刚触发 T2 临场终版，提前推进一次 GitHub 同步
            if t2_hits and not args.no_git:
                sync_to_github(repo, branch=branch)
                last_push = now

        # 3. 定时安全回推 GitHub（每 30 分钟，防清盘）
        if not args.no_git and (now - last_push >= push_interval):
            sync_to_github(repo, branch=branch)
            last_push = now

        # 每天清理一次过期 T2 触发集合
        if len(t2_triggered) > 500:
            t2_triggered.clear()

        STOP_EVENT.wait(15.0)

    if srv:
        srv.shutdown()
    conn.close()
    log("[SYS] Altare Worker 已安全退出")


if __name__ == "__main__":
    main()
