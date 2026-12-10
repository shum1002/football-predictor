#!/usr/bin/env python3
"""
从 SportAPI.ai（免费层 1,000 次/天 + 7,000 次/月，147 联赛）同步赛事，
作为比赛板块「今日热门」的补充兜底源，输出 sportapi_cache.json。
结构与 football_data_cache.json 对齐（{leagues: {AF联赛ID: {name, recent, upcoming}}}，
date/time 取 kickoff_utc 的 UTC 日期与时分，与既有缓存口径一致），
前端 loadToday 的缓存兜底链可直接消费。
凭证通过环境变量 SPORTAPI_KEY 注入，未配置时自动跳过不报错。

真实契约（2026-12-09 实测核对，文档 https://sportapi.ai/docs）：
- 基址 https://sportapi.ai/api，鉴权头 X-Api-Key（Key 以 sk_live_ 开头）。
- 端点 GET /fixtures/date/{YYYY-MM-DD}（日期为 CET 日历），响应
  {success, date, data: [...]}；每场含 league_name、home_team、away_team、
  kickoff_utc（ISO UTC）、home_score/away_score、status
  （Scheduled / LIVE / FT / AET / PENS / Postponed / Cancelled / Suspended）。
- 每次运行取 UTC 昨日/今日/明日三天（3 次请求），合并去重。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API_BASE = "https://sportapi.ai/api"

# SportAPI 联赛名 -> 本站 LG 的 AF 联赛 ID（仅映射站内已建联赛，未知联赛跳过）
LEAGUE_NAME2ID = {
    "Premier League": "39", "La Liga": "140", "Spanish La Liga": "140",
    "Serie A": "135", "Italian Serie A": "135",
    "Bundesliga": "78", "German Bundesliga": "78",
    "Ligue 1": "61", "French Ligue 1": "61",
    "UEFA Champions League": "2", "Champions League": "2",
    "UEFA Europa League": "3", "Europa League": "3",
    "UEFA Conference League": "848", "Conference League": "848",
    "Championship": "40", "League One": "41", "League Two": "42",
    "Eredivisie": "88", "Dutch Eredivisie": "88",
    "Primeira Liga": "94", "Portuguese Primeira Liga": "94",
    "Super Lig": "203", "Turkish Super Lig": "203",
    "Scottish Premiership": "179", "Danish Superliga": "119",
    "Chinese Super League": "169", "J1 League": "98", "Japanese J1 League": "98",
    "MLS": "253",
    "Serie A Brazil": "71", "Brasileirao": "71", "Brazilian Serie A": "71",
    "Italian Serie B": "136", "Serie B": "136",
    "Spanish La Liga 2": "141", "La Liga 2": "141", "Segunda Division": "141",
    # 注意：勿把 "Saudi Arabian League" 映射到 307——实测该名下返回的是沙特低级别联赛
    # 球队（阿布哈/费萨里/迪里亚等），映射到沙特超会造成积分榜/赛程串扰（N44）；
    # 顶级联赛只认 "Saudi Pro League"
    "Saudi Pro League": "307",
}

FINISHED = ("FT", "AET", "PENS")


def api_get(path: str, key: str, timeout: int = 25):
    req = urllib.request.Request(
        API_BASE + path,
        headers={"X-Api-Key": key, "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_fixtures(items):
    leagues = {}
    seen = set()
    for it in items:
        af_id = LEAGUE_NAME2ID.get(it.get("league_name") or "")
        if not af_id:
            continue
        home = it.get("home_team") or ""
        away = it.get("away_team") or ""
        if not home or not away:
            continue
        ko = it.get("kickoff_utc") or ""
        date_s, time_s = ko[:10], ko[11:16]
        if not date_s:
            continue
        dedup = (af_id, home, away, date_s)
        if dedup in seen:
            continue
        seen.add(dedup)
        status = it.get("status") or ""
        rec = {"date": date_s, "time": time_s, "round": it.get("stage") or "",
               "home": home, "away": away}
        bucket = leagues.setdefault(
            af_id, {"name": it.get("league_name") or "", "recent": [], "upcoming": []})
        if status in FINISHED and it.get("home_score") is not None and it.get("away_score") is not None:
            rec["hg"], rec["ag"] = int(it["home_score"]), int(it["away_score"])
            bucket["recent"].append(rec)
        elif status == "Scheduled":
            bucket["upcoming"].append(rec)
        # LIVE / Postponed / Cancelled / Suspended 不入缓存（与原脚本口径一致）
    for b in leagues.values():
        b["recent"].sort(key=lambda r: (r["date"], r["time"]), reverse=True)
        b["upcoming"].sort(key=lambda r: (r["date"], r["time"]))
        b["recent"] = b["recent"][:15]
        b["upcoming"] = b["upcoming"][:20]
    return leagues


def main():
    key = (os.environ.get("SPORTAPI_KEY") or "").strip()
    if not key:
        print("[SKIP] SPORTAPI_KEY not set; skipping SportAPI sync.")
        return
    now_utc = datetime.now(timezone.utc)
    days = [(now_utc + timedelta(days=d)).strftime("%Y-%m-%d") for d in (-1, 0, 1)]
    items, used = [], []
    for d in days:
        try:
            payload = api_get(f"/fixtures/date/{d}", key)
            got = payload.get("data") if isinstance(payload, dict) else None
            if isinstance(got, list):
                items.extend(got)
                used.append(d)
            else:
                print(f"[WARN] {d} -> unexpected payload shape", file=sys.stderr)
        except urllib.error.HTTPError as e:
            print(f"[WARN] {d} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] {d} -> {e}", file=sys.stderr)
    leagues = parse_fixtures(items)
    if not leagues:
        print("[WARN] SportAPI returned no mappable fixtures; cache not written.")
        return
    out = {
        "updatedAt": now_utc.strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SportAPI.ai",
        "endpoint": "/fixtures/date/{date} x" + str(len(used)),
        "leagues": leagues,
    }
    out_path = Path(__file__).resolve().parent.parent / "sportapi_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    n = sum(len(v["recent"]) + len(v["upcoming"]) for v in leagues.values())
    print(f"[OK] Wrote {out_path}: {len(leagues)} leagues, {n} fixtures via dates {used}.")


if __name__ == "__main__":
    main()
