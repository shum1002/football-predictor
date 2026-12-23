#!/usr/bin/env python3
"""
从 Sports Data Platform（SDP）Sandbox 同步英超 + 西甲的积分榜与赛程，
输出 sdp_cache.json，结构与 sportmonks_cache.json 同构
（{leagues: {AF联赛ID: {season, name, standings, recent, upcoming}}}），
作数据板块这两个联赛在缓存兜底链尾的又一数据源。
契约（2026-12-09 实测）：Base https://api.sportsdataplatform.me，
请求头 x-api-key；Sandbox 1,000 次/月、5 次/分；已选联赛 Premier League(E0)/La Liga(SP1)，
权限 events:read / teams:read。无 standings 专用端点，积分榜由
GET /v1/events?competitionId=<UUID>&from=&to=&limit=500 的完赛事件本地计算。
调用间隔 ≥13 秒（压 5 次/分上限）；单次运行仅需约 3 次调用。
凭证通过环境变量 SDP_API_KEY 注入，未配置时自动跳过不报错。
SDP -> 本站 AF ID：Premier League->39、La Liga->140。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASE = "https://api.sportsdataplatform.me"
LEAGUES = {"Premier League": "39", "La Liga": "140"}  # SDP canonicalName -> 本站 AF ID
MIN_INTERVAL = 13.0

_last_call = 0.0


def api_get(path, key, timeout=60):
    global _last_call
    wait = MIN_INTERVAL - (time.time() - _last_call)
    if _last_call and wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        headers={"x-api-key": key, "User-Agent": "football-predictor-sync/1.0"},
    )
    _last_call = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_events(comp_id, key):
    now = datetime.now(timezone.utc)
    lo = (now - timedelta(days=240)).strftime("%Y-%m-%d")
    hi = (now + timedelta(days=60)).strftime("%Y-%m-%d")
    rows, cursor = [], None
    for _ in range(5):  # 分页上限保护
        q = {"competitionId": comp_id, "from": lo, "to": hi, "limit": 200, "lang": "en"}  # limit 上限 200（实测）
        if cursor:
            q["cursor"] = cursor
        payload = api_get(f"/v1/events?{urllib.parse.urlencode(q)}", key)
        rows.extend(payload.get("data") or [])
        meta = payload.get("meta") or {}
        if not meta.get("hasMore") or not meta.get("nextCursor"):
            break
        cursor = meta["nextCursor"]
    return rows


def build_league(events):
    table, recent, upcoming = {}, [], []
    finished = []
    for e in events:
        parts = {p.get("role"): p for p in (e.get("participants") or [])}
        home = (parts.get("home") or {}).get("canonicalName") or (parts.get("home") or {}).get("name") or ""
        away = (parts.get("away") or {}).get("canonicalName") or (parts.get("away") or {}).get("name") or ""
        if not home or not away:
            continue
        start = e.get("startsAt") or ""
        rec = {"date": start[:10], "time": start[11:16], "round": e.get("stage") or "",
               "home": home, "away": away}
        status = e.get("status") or ""
        if status == "finished" and e.get("homeScore") is not None and e.get("awayScore") is not None:
            rec["hg"], rec["ag"] = e["homeScore"], e["awayScore"]
            recent.append(rec)
            finished.append((start, home, away, rec["hg"], rec["ag"]))
        elif status in ("scheduled", "not_started", "postponed"):
            upcoming.append(rec)
    finished.sort(key=lambda x: x[0])
    for _, home, away, hg, ag in finished:
        for team, gf, ga, res in ((home, hg, ag, "W" if hg > ag else "D" if hg == ag else "L"),
                                  (away, ag, hg, "W" if ag > hg else "D" if ag == hg else "L")):
            t = table.setdefault(team, {"team_name": team, "played": 0, "won": 0, "drawn": 0,
                                        "lost": 0, "gf": 0, "ga": 0, "pts": 0, "_form": []})
            t["played"] += 1
            t["gf"] += gf
            t["ga"] += ga
            if res == "W":
                t["won"] += 1
                t["pts"] += 3
            elif res == "D":
                t["drawn"] += 1
                t["pts"] += 1
            else:
                t["lost"] += 1
            t["_form"].append(res)
    standings = sorted(table.values(),
                       key=lambda t: (-t["pts"], -(t["gf"] - t["ga"]), -t["gf"], t["team_name"]))
    for i, t in enumerate(standings, 1):
        t["position"] = i
        t["form"] = "".join(t.pop("_form")[-5:])
    recent.sort(key=lambda r: (r["date"], r["time"]), reverse=True)
    # 沙箱源偶有状态未更新的过期 scheduled 事件，过滤掉明显过期的
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")
    upcoming = [u for u in upcoming if u["date"] >= cutoff]
    upcoming.sort(key=lambda r: (r["date"], r["time"]))
    return standings, recent[:15], upcoming[:20]


def main():
    key = (os.environ.get("SDP_API_KEY") or "").strip().strip("\"'")
    if not key:
        print("[SKIP] SDP_API_KEY not set; skipping SDP sync.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Sports Data Platform",
        "leagues": {},
    }
    try:
        directory = api_get("/v1/directory/competitions", key)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "ignore")[:300] if e.fp else ""
        print(f"[WARN] SDP directory -> HTTP {e.code} {body}", file=sys.stderr)
        return
    except Exception as e:
        print(f"[WARN] SDP directory -> {e}", file=sys.stderr)
        return
    comp_ids = {}
    for c in directory.get("data") or []:
        if c.get("canonicalName") in LEAGUES:
            comp_ids[c["canonicalName"]] = c["id"]
    for name, af_id in LEAGUES.items():
        cid = comp_ids.get(name)
        if not cid:
            print(f"[WARN] SDP competition not entitled/found: {name}", file=sys.stderr)
            continue
        try:
            events = fetch_events(cid, key)
            standings, recent, upcoming = build_league(events)
            season = next((e.get("season") for e in events if e.get("season")), "")
            if standings or recent or upcoming:
                out["leagues"][af_id] = {"season": season, "name": name, "standings": standings,
                                         "recent": recent, "upcoming": upcoming}
                print(f"[OK] SDP {name} (af={af_id}): {len(standings)} teams, {len(recent)} recent, {len(upcoming)} upcoming")
        except urllib.error.HTTPError as e:
            print(f"[WARN] SDP {name} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] SDP {name} -> {e}", file=sys.stderr)
    if not out["leagues"]:
        print("[WARN] SDP returned nothing usable; cache not written.")
        return
    out_path = ROOT / "sdp_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(out['leagues'])} leagues.")


if __name__ == "__main__":
    main()
