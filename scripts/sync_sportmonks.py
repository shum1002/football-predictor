#!/usr/bin/env python3
"""
从 Sportmonks v3 同步积分榜与近期/未来赛程，输出 sportmonks_cache.json，
结构与 openfootball 缓存对齐（{leagues: {AF联赛ID: {...}}}），
作数据板块这些联赛的第二数据源（前端 openLeague 在 football-data.org 缓存后消费）。
凭证通过环境变量 SPORTMONKS_TOKEN 注入（api_token 查询参数），未配置时自动跳过不报错。
覆盖范围（以 token 实际可访问为准，运行前经 /leagues/{id} 实测）：
免费档长期含丹麦超（SM 271）+ 苏超（SM 501），外加每两周轮换的顶级联赛
（2026-12-09 实测轮换为英超 SM 8 + 德甲 SM 82；轮换联赛若到期不可取会自动跳过）。
Sportmonks -> 本站 AF ID：271->119、501->179、8->39、82->78。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API_BASE = "https://api.sportmonks.com/v3/football"
LEAGUES = {271: "119", 501: "179", 8: "39", 82: "78"}  # Sportmonks ID -> 本站 LG 的 AF ID


def api_get(path, token, timeout=45, retries=1):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(
        f"{API_BASE}{path}{sep}api_token={token}",
        headers={"User-Agent": "football-predictor-sync/1.0"},
    )
    last = None
    for _ in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError:
            raise
        except Exception as e:  # 网络抖动（超时等）重试一次
            last = e
    raise last


def league_info(league_id, token):
    data = api_get(f"/leagues/{league_id}?include=currentSeason", token)
    d = data.get("data") or {}
    cs = d.get("currentseason") or d.get("currentSeason") or {}
    return cs.get("id"), cs.get("name") or "", d.get("name") or ""


def parse_standings(payload):
    rows = []
    for r in (payload.get("data") or []):
        part = (r.get("participant") or {})
        det = {d.get("type_id"): d.get("value") for d in (r.get("details") or [])}
        # Sportmonks v3 standings details type（2026-12-09 实测，Arsenal 14场9胜4平1负进21失11）：
        # 129=总场次 130=胜 131=平 132=负 133=进球 134=失球（135起为分主客场明细）
        rows.append({
            "position": r.get("position"),
            "team_name": part.get("name") or "",
            "played": det.get(129) or 0,
            "won": det.get(130) or 0, "drawn": det.get(131) or 0, "lost": det.get(132) or 0,
            "gf": det.get(133) or 0, "ga": det.get(134) or 0,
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
            season_id, season_name, league_name = league_info(sm_id, token)
            standings = []
            if season_id:
                standings = parse_standings(api_get(f"/standings/seasons/{season_id}?include=participant;details", token))
            fx = {"data": []}
            page = 1
            while page <= 6:  # 60 天窗口单联赛最多约百场，分页上限保护
                payload = api_get(f"/fixtures/between/{lo}/{hi}?filters=fixtureLeagues:{sm_id}"
                                  f"&include=participants;scores;state&page={page}", token)
                fx["data"].extend(payload.get("data") or [])
                pag = payload.get("pagination") or {}
                if not pag.get("has_more"):
                    break
                page += 1
            recent, upcoming = parse_fixtures(fx)
            if standings or recent or upcoming:
                out["leagues"][af_id] = {"season": season_name, "name": league_name, "standings": standings,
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
