#!/usr/bin/env python3
"""
从 5DollarFootballAPI（免费层 60 次/小时，仅五大联赛，Bet365 盘口）同步未来 4 天
五大联赛场次与 Bet365 1X2 赔率，输出 fivedollar_cache.json，结构与
intl_odds_cache.json 对齐（{matches:[{home, away, date, odds:[主,平,客], book}]}），
供预测卡片作赔率补充；每场另附 corners/cards/goals 字段（前端暂未消费，备用）。
公开使用须署名「Football data by 5DollarFootballAPI」（前端已标注）。
凭证通过环境变量 FIVEDOLLAR_API_KEY 注入，未配置时自动跳过不报错。

API 契约（2026-12-09 实测核实，文档 5dollarfootballapi.com/docs）：
- 基址 https://api.5dollarfootballapi.com/v1，鉴权 Authorization: Bearer <key>
- GET /v1/fixtures?start_time=<unix>&end_time=<unix>：时间窗最长 24h，
  返回 data[]（id、league{name}、teams{home/away{name}}、kickoff_utc、status、
  goals、corners{home,away}、cards{home/away{yellow,red}}）
- 赔率在列表 include=odds 需 Pro 档；免费档逐场 GET /v1/fixtures/{id}/odds，
  返回 data.bookmakers[]（slug=bet365）.odds["1x2"]{opening, closing, inplay}
- 免费层 60 次/小时：本脚本 = 4 次日窗扫描 + 逐场赔率（仅未完赛场次，上限 45 次），
  读 X-RateLimit-Remaining，额度将尽或遇 429 即停赔率抓取、保留已得数据。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API_BASE = "https://api.5dollarfootballapi.com/v1"
SCAN_DAYS = 4          # 今天起逐日扫未来 4 天（含今天）
MAX_ODDS_CALLS = 45    # 60 次/小时额度内为赔率调用留的上限


def api_get(path: str, key: str, timeout: int = 25):
    req = urllib.request.Request(
        API_BASE + path,
        headers={"Authorization": f"Bearer {key}", "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        remaining = resp.headers.get("X-RateLimit-Remaining")
        return json.loads(resp.read().decode("utf-8")), (int(remaining) if remaining and remaining.isdigit() else None)


def fetch_day_fixtures(day_start_ts: int, key: str):
    """拉取一个 24h 窗口的全部场次（简单翻页，最多 3 页）。"""
    items = []
    page = 1
    while page <= 3:
        payload, _ = api_get(
            f"/fixtures?start_time={day_start_ts}&end_time={day_start_ts + 86400}&per_page=100&page={page}", key)
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, list) or not data:
            break
        items.extend(data)
        pag = payload.get("pagination") or {}
        total_pages = pag.get("total_pages") or pag.get("pages") or 1
        if page >= total_pages:
            break
        page += 1
    return items


def pick_1x2(odds_payload):
    """从 /fixtures/{id}/odds 响应里取 Bet365 1X2：优先 inplay > closing > opening。"""
    data = odds_payload.get("data") if isinstance(odds_payload, dict) else None
    books = (data or {}).get("bookmakers") or []
    book = next((b for b in books if b.get("slug") == "bet365"), books[0] if books else None)
    if not book:
        return None
    mkt = (book.get("odds") or {}).get("1x2") or {}
    for phase in ("inplay", "closing", "opening"):
        node = mkt.get(phase)
        if isinstance(node, dict):
            vals = [node.get("home"), node.get("draw"), node.get("away")]
            if all(isinstance(v, (int, float)) and v > 1 for v in vals):
                return [float(v) for v in vals]
    return None


def main():
    key = (os.environ.get("FIVEDOLLAR_API_KEY") or "").strip()
    if not key:
        print("[SKIP] FIVEDOLLAR_API_KEY not set; skipping 5DollarFootballAPI sync.")
        return
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    fixtures = {}
    for d in range(SCAN_DAYS):
        start_ts = int((today + timedelta(days=d)).timestamp())
        try:
            for fx in fetch_day_fixtures(start_ts, key):
                if isinstance(fx, dict) and fx.get("id") is not None:
                    fixtures[fx["id"]] = fx
        except urllib.error.HTTPError as e:
            print(f"[WARN] day+{d} fixtures -> HTTP {e.code}", file=sys.stderr)
            if e.code == 429:
                break
        except Exception as e:
            print(f"[WARN] day+{d} fixtures -> {e}", file=sys.stderr)
    if not fixtures:
        print("[WARN] 5DollarFootballAPI returned no fixtures in the 4-day window; cache not written.")
        return

    ordered = sorted(fixtures.values(), key=lambda f: f.get("kickoff_ts") or 0)
    odds_by_id = {}
    odds_calls = 0
    for fx in ordered:
        if fx.get("status") not in ("scheduled", "in_play"):
            continue
        if odds_calls >= MAX_ODDS_CALLS:
            print(f"[INFO] odds call cap {MAX_ODDS_CALLS} reached; remaining fixtures cached without odds.")
            break
        try:
            payload, remaining = api_get(f"/fixtures/{fx['id']}/odds", key)
            odds_calls += 1
            o = pick_1x2(payload)
            if o:
                odds_by_id[fx["id"]] = o
            if remaining is not None and remaining <= 2:
                print(f"[INFO] rate limit nearly exhausted (remaining={remaining}); stopping odds fetch.")
                break
        except urllib.error.HTTPError as e:
            odds_calls += 1
            print(f"[WARN] odds {fx['id']} -> HTTP {e.code}", file=sys.stderr)
            if e.code == 429:
                break
        except Exception as e:
            odds_calls += 1
            print(f"[WARN] odds {fx['id']} -> {e}", file=sys.stderr)
        time.sleep(0.15)

    out_matches = []
    for fx in ordered:
        teams = fx.get("teams") or {}
        home = ((teams.get("home") or {}).get("name") or "").strip()
        away = ((teams.get("away") or {}).get("name") or "").strip()
        if not home or not away:
            continue
        entry = {
            "home": home, "away": away,
            "date": str(fx.get("kickoff_utc") or "")[:10],
            "league": (fx.get("league") or {}).get("name") or "",
            "kickoff": fx.get("kickoff_utc") or "",
            "status": fx.get("status") or "",
            "book": "Bet365", "books": 1,
            "corners": fx.get("corners"),
            "cards": fx.get("cards"),
            "goals": fx.get("goals"),
        }
        if fx["id"] in odds_by_id:
            entry["odds"] = odds_by_id[fx["id"]]
        out_matches.append(entry)
    if not out_matches:
        print("[WARN] 5DollarFootballAPI fixtures unusable (no team names); cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "5DollarFootballAPI (Bet365)",
        "attribution": "Football data by 5DollarFootballAPI",
        "matches": out_matches,
    }
    out_path = Path(__file__).resolve().parent.parent / "fivedollar_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: {len(out_matches)} fixtures, {len(odds_by_id)} with Bet365 1X2 odds "
          f"({odds_calls} odds calls).")


if __name__ == "__main__":
    main()
