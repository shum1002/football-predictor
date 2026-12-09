#!/usr/bin/env python3
"""
TheSportsDB（thesportsdb.com）长尾联赛补充源。
背景：ESPN/BSD/SportScore 对东南亚小联赛覆盖不足（2026-12-09 实测：印尼超
Arema vs Java United、PSIM Yogyakarta vs PSS Sleman 正在进行时本站直播列表缺席，
而 TSDB livescore 端点能查到且比分/分钟与雷速对照清单一致）。
本脚本只拉 TSDB 目录内已确认存在、且本站其他源覆盖弱的长尾联赛（印尼/柬埔寨/
泰国/越南/马来西亚），写 tsdb_cache.json，供比赛板块直播/赛程/赛果补齐展示。

Key：环境变量 TSDB_KEY，未设置时用官方公开测试 Key "123"（与 sync_crests_tsdb.py
同一口径；测试 Key 30 次/分钟）。正式长期使用建议注册免费 Key 或 Premium（$9/月）。
调用纪律：单次运行硬顶 25 次（11 联赛 × 2 次 + 1 次全局 livescore），间隔 1.1s。
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEY = os.environ.get("TSDB_KEY", "123")
BASE = f"https://www.thesportsdb.com/api/v1/json/{KEY}"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
MAX_CALLS = 25

# TSDB 联赛 ID -> (英文名, 中文名)；均为 search_all_leagues 实测存在、当季有数据的长尾联赛
GAP_LEAGUES = {
    4790: ("Indonesian Super League", "印尼超"),
    5976: ("Indonesian Championship", "印尼甲"),
    5977: ("Indonesian I-League Cup", "印尼联赛杯"),
    4793: ("Cambodian Premier League", "柬埔寨超"),
    5859: ("Cambodian Hun Sen Cup", "柬埔寨杯"),
    4743: ("Thai Premier League", "泰超"),
    4744: ("Thai League 2", "泰甲"),
    4803: ("Vietnamese V.League 1", "越南甲"),
    5214: ("Vietnam V.League 2", "越南乙"),
    4792: ("Malaysian Super League", "马来超"),
    5191: ("Malaysia Cup", "马来西亚杯"),
}

_calls = [0]


def get(path):
    _calls[0] += 1
    if _calls[0] > MAX_CALLS:
        raise RuntimeError(f"call cap {MAX_CALLS} exceeded")
    if _calls[0] > 1:
        time.sleep(1.1)
    req = urllib.request.Request(f"{BASE}{path}", headers=UA)
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode("utf-8"))


def status_of(e):
    st = (e.get("strStatus") or "").strip()
    if st in ("FT", "AET", "AP", "PEN", "Match Finished", "Finished"):
        return "finished"
    if st in ("1H", "2H", "HT", "ET", "BT", "P", "LIVE", "IN PLAY"):
        return "live"
    prog = e.get("strProgress")
    if prog not in (None, "", "0") and st not in ("NS", ""):
        return "live"
    return "upcoming"


def to_item(e, lid):
    ts = e.get("strTimestamp") or ""
    if ts and not ts.endswith("Z"):
        ts += "Z"
    if not ts and e.get("dateEvent"):
        ts = f"{e['dateEvent']}T{(e.get('strTime') or '00:00:00')}Z"
    hs, as_ = e.get("intHomeScore"), e.get("intAwayScore")
    return {
        "id": str(e.get("idEvent") or ""),
        "leagueId": str(lid),
        "league": (GAP_LEAGUES[lid][0]),
        "home": e.get("strHomeTeam") or "",
        "away": e.get("strAwayTeam") or "",
        "hs": int(hs) if hs not in (None, "") else None,
        "as": int(as_) if as_ not in (None, "") else None,
        "status": status_of(e),
        "statusTxt": (e.get("strStatus") or "").strip(),
        "progress": e.get("strProgress") or "",
        "time": ts,
        "round": e.get("intRound") or "",
        "homeBadge": e.get("strHomeTeamBadge") or "",
        "awayBadge": e.get("strAwayTeamBadge") or "",
        "leagueBadge": e.get("strLeagueBadge") or "",
        "venue": e.get("strVenue") or "",
    }


def main():
    live_fresh = {}
    try:
        j = get("/livescore.php?s=Soccer")
        for e in (j.get("events") or j.get("livescore") or []):
            if str(e.get("idLeague")) in {str(k) for k in GAP_LEAGUES}:
                live_fresh[str(e.get("idEvent"))] = e
    except Exception as ex:
        print(f"[WARN] tsdb livescore -> {ex}", file=sys.stderr)

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    items, seen = [], set()
    for lid in GAP_LEAGUES:
        for path in (f"/eventsday.php?d={today}&s=Soccer&l={lid}",
                     f"/eventspastleague.php?id={lid}"):
            try:
                j = get(path)
            except Exception as ex:
                print(f"[WARN] tsdb {path} -> {ex}", file=sys.stderr)
                continue
            for e in (j.get("events") or []):
                eid = str(e.get("idEvent") or "")
                if not eid or eid in seen:
                    continue
                seen.add(eid)
                it = to_item(e, lid)
                f = live_fresh.get(eid)
                if f:  # 全局 livescore 的比分/分钟更新鲜，覆盖之
                    it.update(to_item(f, lid) | {"time": it["time"]})
                if it["home"] and it["away"]:
                    items.append(it)
    items.sort(key=lambda x: (x["time"] or "", x["leagueId"]))
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "TheSportsDB",
        "matches": items,
    }
    p = ROOT / "tsdb_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    live = [i for i in items if i["status"] == "live"]
    print(f"Wrote {p}: {len(items)} matches ({len(live)} live), {_calls[0]} calls.")
    for i in live:
        print(f"  LIVE {i['league']}: {i['home']} {i['hs']}-{i['as']} {i['away']} ({i['progress']}')")


if __name__ == "__main__":
    main()
