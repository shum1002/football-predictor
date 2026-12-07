#!/usr/bin/env python3
"""
从 football-data.org v4（免费层 12 项主流赛事，限流 10 次/分钟）定时同步积分榜与赛程，
输出为静态 JSON 文件 football_data_cache.json。
凭证通过环境变量 FOOTBALL_DATA_TOKEN 注入（GitHub Secrets），未配置时自动跳过不报错。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_BASE = "https://api.football-data.org/v4"

# football-data.org 免费层 12 项赛事代码 -> index.html 中的 LG ID
COMP_MAP = {
    "PL": "39",    # 英超
    "PD": "140",   # 西甲
    "SA": "135",   # 意甲
    "BL1": "78",   # 德甲
    "FL1": "61",   # 法甲
    "CL": "2",     # 欧冠
    "DED": "88",   # 荷甲
    "PPL": "94",   # 葡超
    "ELC": "40",   # 英冠
    "BSA": "71",   # 巴甲
    "EC": "4",     # 欧洲杯
    "WC": "1",     # 世界杯
}


def api_get(path: str, token: str, timeout: int = 20):
    req = urllib.request.Request(
        API_BASE + path,
        headers={"X-Auth-Token": token, "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_standings(payload: dict) -> list:
    standings = payload.get("standings") or []
    total = next((s for s in standings if s.get("type") == "TOTAL"), standings[0] if standings else None)
    if not total:
        return []
    out = []
    for r in total.get("table") or []:
        tm = r.get("team") or {}
        form = (r.get("form") or "").replace(",", "")
        out.append({
            "position": r.get("position"),
            "team_name": tm.get("shortName") or tm.get("name") or "",
            "played": r.get("playedGames", 0),
            "won": r.get("won", 0),
            "drawn": r.get("draw", 0),
            "lost": r.get("lost", 0),
            "gf": r.get("goalsFor", 0),
            "ga": r.get("goalsAgainst", 0),
            "gd": r.get("goalDifference", 0),
            "pts": r.get("points", 0),
            "form": form[-5:],
        })
    return out


def parse_matches(payload: dict):
    finished, upcoming = [], []
    for m in payload.get("matches") or []:
        utc = m.get("utcDate") or ""
        dt = utc[:10]
        tm = utc[11:16] if len(utc) >= 16 else ""
        h = (m.get("homeTeam") or {}).get("shortName") or (m.get("homeTeam") or {}).get("name") or ""
        a = (m.get("awayTeam") or {}).get("shortName") or (m.get("awayTeam") or {}).get("name") or ""
        if not h or not a:
            continue
        sc = m.get("score") or {}
        ft = sc.get("fullTime") or {}
        ht = sc.get("halfTime") or {}
        rec = {
            "date": dt,
            "time": tm,
            "round": f"第{m['matchday']}轮" if m.get("matchday") else (m.get("stage") or ""),
            "home": h,
            "away": a,
        }
        st = m.get("status") or ""
        if st == "FINISHED" and ft.get("home") is not None and ft.get("away") is not None:
            rec["hg"] = int(ft["home"])
            rec["ag"] = int(ft["away"])
            if ht.get("home") is not None and ht.get("away") is not None:
                rec["ht"] = f"{ht['home']}-{ht['away']}"
            finished.append(rec)
        elif st in ("SCHEDULED", "TIMED", "IN_PLAY", "PAUSED"):
            upcoming.append(rec)
    finished.sort(key=lambda r: (r["date"], r["time"]), reverse=True)
    upcoming.sort(key=lambda r: (r["date"], r["time"]))
    return finished[:15], upcoming[:20]


def main():
    token = (os.environ.get("FOOTBALL_DATA_TOKEN") or "").strip()
    if not token:
        print("[SKIP] FOOTBALL_DATA_TOKEN not set; skipping football-data.org sync.")
        return

    out_path = Path(__file__).resolve().parent.parent / "football_data_cache.json"
    result = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "football-data.org (v4)",
        "leagues": {},
    }

    for code, af_id in COMP_MAP.items():
        stand_rows, recent, upcoming, season_label, comp_name = [], [], [], "", ""
        try:
            sp = api_get(f"/competitions/{code}/standings", token)
            stand_rows = parse_standings(sp)
            comp_name = (sp.get("competition") or {}).get("name") or code
            sea = sp.get("season") or {}
            if sea.get("startDate") and sea.get("endDate"):
                season_label = f"{sea['startDate'][:4]}-{sea['endDate'][2:4]}"
        except urllib.error.HTTPError as e:
            print(f"[WARN] standings {code} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] standings {code} -> {e}", file=sys.stderr)
        time.sleep(6.5)  # 严格遵守免费层 10 次/分钟限流

        try:
            mp = api_get(f"/competitions/{code}/matches", token)
            recent, upcoming = parse_matches(mp)
        except urllib.error.HTTPError as e:
            print(f"[WARN] matches {code} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] matches {code} -> {e}", file=sys.stderr)
        time.sleep(6.5)

        if stand_rows or recent or upcoming:
            result["leagues"][af_id] = {
                "season": season_label,
                "name": comp_name,
                "standings": stand_rows,
                "recent": recent,
                "upcoming": upcoming,
            }
            print(f"[OK] {code} (id={af_id}): {len(stand_rows)} teams, {len(recent)} recent, {len(upcoming)} upcoming")

    out_path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(result['leagues'])} leagues.")


if __name__ == "__main__":
    main()
