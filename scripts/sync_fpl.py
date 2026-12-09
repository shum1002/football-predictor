#!/usr/bin/env python3
"""
同步 Fantasy Premier League 官方公开接口（免 Key、无需注册）的英超数据，
输出 fpl_cache.json：20 队球员可用状态（伤停/停赛/出场存疑 + 官方 news + 出场概率）
与近两轮赛程。供预测卡「伤停与阵容」区在英超场次做补充展示（仅展示，不改 λ）。
数据源：https://fantasy.premierleague.com/api/bootstrap-static/ 与 /api/fixtures/
（英超官网同源公开接口；无 CORS，故由 VM 生成静态缓存、前端只消费缓存。）
"""
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://fantasy.premierleague.com/api"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}

# FPL 队名 -> API-Football 队名（前端 TEAM_EN 口径），保证前端按英文名命中
TEAM_FIX = {
    "Man City": "Manchester City",
    "Man Utd": "Manchester United",
    "Spurs": "Tottenham",
    "Newcastle": "Newcastle",
    "Wolves": "Wolverhampton Wanderers",
    "Brighton": "Brighton",
    "West Ham": "West Ham",
    "Nott'm Forest": "Nottingham Forest",
    "Leeds": "Leeds",
    "Sunderland": "Sunderland",
    "Everton": "Everton",
    "Fulham": "Fulham",
    "Crystal Palace": "Crystal Palace",
    "Brentford": "Brentford",
    "Aston Villa": "Aston Villa",
    "Bournemouth": "Bournemouth",
    "Burnley": "Burnley",
    "Chelsea": "Chelsea",
    "Arsenal": "Arsenal",
    "Liverpool": "Liverpool",
}
POS = {1: "G", 2: "D", 3: "M", 4: "F"}
STATUS = {"a": "可用", "d": "出场存疑", "i": "受伤", "s": "停赛", "u": "不可用", "n": "无资格"}


def get(path):
    req = urllib.request.Request(BASE + path, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    bs = get("/bootstrap-static/")
    fx = get("/fixtures/")
    teams = {t["id"]: TEAM_FIX.get(t["name"], t["name"]) for t in bs["teams"]}
    events = bs.get("events") or []
    cur = next((e["id"] for e in events if e.get("is_current")), None)
    if cur is None:
        cur = next((e["id"] for e in events if e.get("is_next")), 1)
    out_teams = {}
    for t in bs["teams"]:
        out_teams[teams[t["id"]]] = {"flags": []}
    for el in bs["elements"]:
        st = el.get("status") or "a"
        news = (el.get("news") or "").strip()
        if st == "a" and not news:
            continue
        # 已转会/外租的球员不再属于本队阵容（FPL 仍保留条目），展示伤停时剔除避免挤占
        if st == "u" and ("joined" in news or "loan" in news):
            continue
        out_teams[teams[el["team"]]]["flags"].append({
            "name": el.get("web_name") or "",
            "pos": POS.get(el.get("element_type"), "M"),
            "status": STATUS.get(st, st),
            "note": news,
            "chance": el.get("chance_of_playing_next_round"),
        })
    for v in out_teams.values():
        v["flags"].sort(key=lambda p: (p["chance"] is None, p["chance"] if p["chance"] is not None else 101))
        v["flags"] = v["flags"][:10]
    fixtures = []
    for f in fx:
        if f.get("event") is None or f["event"] < cur or f["event"] > cur + 1:
            continue
        fixtures.append({
            "gw": f["event"],
            "home": teams.get(f["team_h"], ""),
            "away": teams.get(f["team_a"], ""),
            "kickoff": f.get("kickoff_time"),
            "finished": bool(f.get("finished")),
            "hs": f.get("team_h_score"), "as": f.get("team_a_score"),
        })
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Fantasy Premier League official API",
        "gameweek": cur,
        "teams": out_teams,
        "fixtures": fixtures,
    }
    p = ROOT / "fpl_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    nflags = sum(len(v["flags"]) for v in out_teams.values())
    print(f"Wrote {p}: {len(out_teams)} teams, {nflags} flagged players, {len(fixtures)} fixtures (GW{cur}-{cur + 1}).")


if __name__ == "__main__":
    main()
