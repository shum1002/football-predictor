#!/usr/bin/env python3
"""
从 SportAPI.ai（免费层 1,000 次/天 + 7,000 次/月，147 联赛）同步今日赛事，
作为比赛板块「今日热门」的补充兜底源，输出 sportapi_cache.json。
结构与 football_data_cache.json 对齐（{leagues: {AF联赛ID: {name, recent, upcoming}}}），
前端 loadToday 的缓存兜底链可直接消费。
凭证通过环境变量 SPORTAPI_KEY 注入，未配置时自动跳过不报错。
注：端点路径按官方文档风格（基址 https://sportapi.ai/api，X-Api-Key 头）编写，
Key 到位后首次运行请核对 [OK]/[WARN] 输出，必要时调整 FIXTURE_PATHS。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API_BASE = "https://sportapi.ai/api"
FIXTURE_PATHS = ["/football/fixtures", "/football/matches", "/fixtures"]

# SportAPI 联赛名 -> 本站 LG 的 AF 联赛 ID（仅映射站内已建联赛，未知联赛跳过）
LEAGUE_NAME2ID = {
    "Premier League": "39", "La Liga": "140", "Serie A": "135", "Bundesliga": "78",
    "Ligue 1": "61", "UEFA Champions League": "2", "Champions League": "2",
    "Championship": "40", "Eredivisie": "88", "Primeira Liga": "94",
    "Super Lig": "203", "Scottish Premiership": "179", "Danish Superliga": "119",
    "Chinese Super League": "169", "J1 League": "98", "MLS": "253",
    "Serie A Brazil": "71", "Brasileirao": "71",
}


def api_get(path: str, key: str, timeout: int = 20):
    req = urllib.request.Request(
        API_BASE + path,
        headers={"X-Api-Key": key, "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick_list(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for k in ("data", "fixtures", "matches", "results", "events"):
            if isinstance(payload.get(k), list):
                return payload[k]
    return []


def team_name(side):
    if isinstance(side, dict):
        return side.get("name") or side.get("team") or ""
    return str(side or "")


def parse_fixtures(items, today_str):
    leagues = {}
    for it in items:
        lg = it.get("league") or it.get("competition") or {}
        lg_name = lg.get("name") if isinstance(lg, dict) else str(lg or "")
        af_id = LEAGUE_NAME2ID.get(lg_name)
        if not af_id:
            continue
        home = team_name(it.get("home_team") or it.get("homeTeam") or it.get("home"))
        away = team_name(it.get("away_team") or it.get("awayTeam") or it.get("away"))
        if not home or not away:
            continue
        date_s = str(it.get("date") or it.get("kickoff") or it.get("start_time") or "")[:10]
        time_s = str(it.get("date") or it.get("kickoff") or "")[11:16]
        status = str(it.get("status") or "").lower()
        sc = it.get("score") or {}
        hg = sc.get("home") if isinstance(sc, dict) else it.get("home_score")
        ag = sc.get("away") if isinstance(sc, dict) else it.get("away_score")
        rec = {"date": date_s or today_str, "time": time_s, "round": "", "home": home, "away": away}
        bucket = leagues.setdefault(af_id, {"name": lg_name, "recent": [], "upcoming": []})
        if status in ("finished", "ft", "ended") and hg is not None and ag is not None:
            rec["hg"], rec["ag"] = int(hg), int(ag)
            bucket["recent"].append(rec)
        elif status not in ("live", "inplay", "in_play"):
            bucket["upcoming"].append(rec)
    return leagues


def main():
    key = (os.environ.get("SPORTAPI_KEY") or "").strip()
    if not key:
        print("[SKIP] SPORTAPI_KEY not set; skipping SportAPI sync.")
        return
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    items, used = [], ""
    for p in FIXTURE_PATHS:
        try:
            payload = api_get(f"{p}?date={today}", key)
            items = pick_list(payload)
            if items:
                used = p
                break
        except urllib.error.HTTPError as e:
            print(f"[WARN] {p} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] {p} -> {e}", file=sys.stderr)
    leagues = parse_fixtures(items, today)
    if not leagues:
        print("[WARN] SportAPI returned no mappable fixtures; cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SportAPI.ai",
        "endpoint": used,
        "leagues": leagues,
    }
    out_path = Path(__file__).resolve().parent.parent / "sportapi_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    n = sum(len(v["recent"]) + len(v["upcoming"]) for v in leagues.values())
    print(f"Wrote {out_path}: {len(leagues)} leagues, {n} fixtures via {used}.")


if __name__ == "__main__":
    main()
