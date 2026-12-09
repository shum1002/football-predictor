#!/usr/bin/env python3
"""
iSports API（15 天全功能试用，约 2026-12-24 到期；200 次/天/运动，实时延迟 2 分钟）
交叉核对接入 —— 该商条款限制再分发，本脚本只做赛程交叉核对与覆盖评估，
不把其比分/赔率作为站内主展示数据源；前端仅在竞彩页交叉核对行展示命中计数。

实测契约（2026-12-09 验证，文档 https://www.isportsapi.com/en/docs.html）：
- 基址 https://api.isportsapi.com ，鉴权为查询参数 api_key（注意：参数名是 api_key 不是 apikey）
- GET /sport/football/livescores        今日（GMT+0）全部比赛，含角球/红黄牌/hasLineup
- GET /sport/football/schedule/basic?date=YYYY-MM-DD  指定 UTC 日赛程（精简字段）
- GET /sport/football/league/basic      全部联赛目录（2,334 条）
- GET /sport/football/injury            未来 3 天伤停（可用）；/lineups 可用（复数形）
- /standings、/corner、/lineup（单数形）实测返回 code=2「haven't purchased」，试用不含
凭证通过环境变量 ISPORTS_API_KEY 注入，未配置时自动跳过不报错。
单次运行调用：livescores 1 次 + 每个竞彩跨 UTC 日 1 次 schedule（通常合计 ≤3 次）。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://api.isportsapi.com/sport/football"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
# iSports feed 含大量青年/女足/预备队同名队，配对前必须剔除，避免假阳性命中
BAD = ("u19", "u20", "u21", "u23", "(w)", "women", "youth", "reserve")


def norm2(s):
    """在站内 norm 基础上统一 saint/st 缩写差异（如 Union St Gilloise vs Saint Gilloise）。"""
    return norm(s).replace("saint", "st")


def get(path, key, tries=2):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(f"{BASE}{path}{sep}api_key={key}", headers=UA)
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                j = json.loads(r.read().decode("utf-8"))
            if j.get("code") == 0:
                return j.get("data") or []
            last = RuntimeError(f"code={j.get('code')} {j.get('message')}")
            if "frequency" not in str(j.get("message") or ""):
                break
        except Exception as e:  # noqa: BLE001
            last = e
        if i + 1 < tries:
            time.sleep(12)  # 频率限制时退避（livescores 类端点约 1 次/10 秒）
    raise last


def jc_utc_dates():
    """竞彩场次（北京时间）覆盖到的 UTC 日期集合（不含 UTC 今日）。"""
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    year = int(str(mj.get("salesDate") or "2026")[:4])
    today_utc = datetime.now(timezone.utc).date()
    dates = set()
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    cst = timezone(timedelta(hours=8))
    for g in groups:
        ko = str(g.get("kickoff") or "")
        try:
            dt = datetime.strptime(f"{year}-{ko}", "%Y-%m-%d %H:%M").replace(tzinfo=cst)
        except ValueError:
            continue
        d = dt.astimezone(timezone.utc).date()
        if d != today_utc:
            dates.add(d)
    return sorted(dates)


def main():
    key = (os.environ.get("ISPORTS_API_KEY") or "").strip()
    if not key:
        print("[SKIP] ISPORTS_API_KEY not set; skipping iSports cross-check.")
        return
    remote = {}

    def ingest(rows):
        for m in rows or []:
            h, a = m.get("homeName") or "", m.get("awayName") or ""
            if not h or not a:
                continue
            hl, al = h.lower(), a.lower()
            if any(b in hl for b in BAD) or any(b in al for b in BAD):
                continue
            remote.setdefault((norm2(h), norm2(a)), m)

    try:
        ingest(get("/livescores", key))
    except Exception as e:  # noqa: BLE001
        print(f"[WARN] isports livescores -> {e}", file=sys.stderr)
        return
    for d in jc_utc_dates():
        try:
            ingest(get(f"/schedule/basic?date={d.isoformat()}", key))
        except Exception as e:  # noqa: BLE001
            print(f"[WARN] isports schedule {d} -> {e}", file=sys.stderr)

    pairs = jc_pairs()
    matched, mismatches = [], []
    for (h, a), (cnh, cna) in sorted(pairs.items(), key=lambda kv: kv[1]):
        h2, a2 = h.replace("saint", "st"), a.replace("saint", "st")
        found = None
        for (rh, ra), m in remote.items():
            if (h2 in rh or rh in h2) and (a2 in ra or ra in a2):
                found = m
                break
        if found:
            matched.append({
                "home": cnh, "away": cna,
                "homeEn": found.get("homeName"), "awayEn": found.get("awayName"),
                "league": found.get("leagueName"), "matchId": found.get("matchId"),
                "status": found.get("status"),
                "kickoffUtc": datetime.fromtimestamp(
                    found.get("matchTime") or 0, timezone.utc
                ).strftime("%Y-%m-%d %H:%M"),
            })
        else:
            mismatches.append({"home": cnh, "away": cna})
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "iSports",
        "checked": len(pairs), "matched": len(matched),
        "matches": matched,
        "mismatches": mismatches[:20],
    }
    p = ROOT / "isports_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(matched)}.")


if __name__ == "__main__":
    main()
