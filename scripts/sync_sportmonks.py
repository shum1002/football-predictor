#!/usr/bin/env python3
"""
从 Sportmonks v3（免费档仅丹麦超 + 苏超）同步这两个联赛的积分榜与近期/未来赛程，
输出 sportmonks_cache.json，结构与 openfootball 缓存对齐（{leagues: {AF联赛ID: {...}}}），
作数据板块这两个联赛的第二数据源（前端 openLeague 在 football-data.org 缓存后消费）。
凭证通过环境变量 SPORTMONKS_TOKEN 注入（api_token 查询参数），未配置时自动跳过不报错。
Sportmonks 联赛 ID：丹麦超 271、苏超 501（官方目录）。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API_BASE = "https://api.sportmonks.com/v3/football"
LEAGUES = {271: "119", 501: "179"}  # Sportmonks ID -> 本站 LG 的 AF ID（丹超/苏超）


def api_get(path, token, timeout=25):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(
        f"{API_BASE}{path}{sep}api_token={token}",
        headers={"User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def current_season_id(league_id, token):
    data = api_get(f"/leagues/{league_id}?include=currentSeason", token)
    d = data.get("data") or {}
    cs = d.get("currentseason") or d.get("currentSeason") or {}
    return cs.get("id")


def parse_standings(payload):
    rows = []
    for r in (payload.get("data") or []):
        part = (r.get("participant") or {})
        det = {d.get("type_id"): d.get("value") for d in (r.get("details") or [])}
        # Sportmonks v3 details type: 129=胜 130=平 131=负 187/188=进/失（以实际返回为准，缺失则回退总场次推导）
        rows.append({
            "position": r.get("position"),
            "team_name": part.get("name") or "",
            "played": r.get("played") or det.get(119) or 0,
            "won": det.get(129) or 0, "drawn": det.get(130) or 0, "lost": det.get(131) or 0,
            "gf": det.get(187) or 0, "ga": det.get(188) or 0,
            "pts": r.get("points") or 0, "form": "",
        })
    rows.sort(key=lambda x: x["position"] or 999)
    return [r for r in rows if r["team_name"]]


def parse_fixtures(payload):
    recent, upcoming = [], []
    now = datetime.now(timezone.utc)
    for f in (payload.get("data") or []):
        parts = {p.get("meta", {}).get("location"): p for p in (f.get("participants") or [])}
        home = (parts.get("home") or {}).get("name") or ""
        away = (parts.get("away") or {}).get("name") or ""
        if not home or not away:
            continue
        start = f.get("starting_at") or ""
        rec = {"date": start[:10], "time": start[11:16], "round": f.get("round") or "",
               "home": home, "away": away}
        scores = {}
        for s in (f.get("scores") or []):
            if s.get("description") == "CURRENT":
                scores[s.get("participant_id")] = s.get("score", {}).get("goals")
        state = (f.get("state") or {}).get("state") or ""
        hid = (parts.get("home") or {}).get("id")
        aid = (parts.get("away") or {}).get("id")
        if state in ("FT", "AET", "FT_PEN") and scores.get(hid) is not None and scores.get(aid) is not None:
            rec["hg"], rec["ag"] = scores[hid], scores[aid]
            recent.append(rec)
        elif state in ("NS", "POSTPONED"):
            upcoming.append(rec)
    recent.sort(key=lambda r: (r["date"], r["time"]), reverse=True)
    upcoming.sort(key=lambda r: (r["date"], r["time"]))
    return recent[:15], upcoming[:20]


def main():
    token = (os.environ.get("SPORTMONKS_TOKEN") or "").strip()
    if not token:
        print("[SKIP] SPORTMONKS_TOKEN not set; skipping Sportmonks sync.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Sportmonks",
        "leagues": {},
    }
    lo = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%d")
    hi = (datetime.now(timezone.utc) + timedelta(days=30)).strftime("%Y-%m-%d")
    for sm_id, af_id in LEAGUES.items():
        try:
            season_id = current_season_id(sm_id, token)
            standings = []
            if season_id:
                standings = parse_standings(api_get(f"/standings/seasons/{season_id}?include=participant", token))
            fx = api_get(f"/fixtures/between/{lo}/{hi}?filter[league_id]={sm_id}&include=participants;scores;state", token)
            recent, upcoming = parse_fixtures(fx)
            if standings or recent or upcoming:
                out["leagues"][af_id] = {"season": "", "name": "", "standings": standings,
                                         "recent": recent, "upcoming": upcoming}
                print(f"[OK] sportmonks {sm_id} (af={af_id}): {len(standings)} teams, {len(recent)} recent, {len(upcoming)} upcoming")
        except urllib.error.HTTPError as e:
            print(f"[WARN] sportmonks {sm_id} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] sportmonks {sm_id} -> {e}", file=sys.stderr)
    if not out["leagues"]:
        print("[WARN] Sportmonks returned nothing usable; cache not written.")
        return
    out_path = Path(__file__).resolve().parent.parent / "sportmonks_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(out['leagues'])} leagues.")


if __name__ == "__main__":
    main()
