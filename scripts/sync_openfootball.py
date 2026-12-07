#!/usr/bin/env python3
"""
从开源公有领域数据集 openfootball/football.json（CC0）同步主流联赛赛程、赛果、积分榜，
并基于 Constantinou & Fenton (2013) 算法计算各队主客场分离的 Pi-Rating 动态实力分，
输出为前端可直接读取的静态文件 leagues_cache.json（无需 API Key，不改动 matches.json）。
"""
import json
import math
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE_URL = "https://raw.githubusercontent.com/openfootball/football.json/master"
SEASONS = ["2026-27", "2025-26"]

# 对应 index.html 中的 LG 联赛 ID -> openfootball/football.json 文件名
LEAGUE_FILES = {
    "39": "en.1.json",     # 英超
    "40": "en.2.json",     # 英冠
    "78": "de.1.json",     # 德甲
    "79": "de.2.json",     # 德乙
    "140": "es.1.json",    # 西甲
    "141": "es.2.json",    # 西乙
    "135": "it.1.json",    # 意甲
    "136": "it.2.json",    # 意乙
    "61": "fr.1.json",     # 法甲
    "62": "fr.2.json",     # 法乙
    "88": "nl.1.json",     # 荷甲
    "94": "pt.1.json",     # 葡超
    "179": "sco.1.json",   # 苏超
    "144": "be.1.json",    # 比甲
    "203": "tr.1.json",    # 土超
}


def fetch_json(url: str, timeout: int = 20):
    req = urllib.request.Request(url, headers={"User-Agent": "football-predictor-sync/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def compute_pi_ratings(finished_matches: list, lam: float = 0.035, gamma: float = 0.70, c: float = 3.0) -> dict:
    """
    Constantinou & Fenton (2013) Pi-Rating:
    每支球队维护独立的主场评分 R_h 与客场评分 R_a，按时间顺序逐场更新。
    """
    ratings = {}

    def get_r(team: str):
        if team not in ratings:
            ratings[team] = [0.0, 0.0]  # [R_home, R_away]
        return ratings[team]

    chrono = sorted(finished_matches, key=lambda r: (r["date"], r["time"]))
    for m in chrono:
        rh = get_r(m["home"])
        ra = get_r(m["away"])
        # 预期净胜球差（基于主队主场分与客队客场分）
        exp_h = (10 ** (abs(rh[0]) / c) - 1.0) * (1.0 if rh[0] >= 0 else -1.0)
        exp_a = (10 ** (abs(ra[1]) / c) - 1.0) * (1.0 if ra[1] >= 0 else -1.0)
        exp_gd = exp_h - exp_a
        act_gd = m["hg"] - m["ag"]
        err = abs(act_gd - exp_gd)
        psi = c * math.log10(1.0 + err)
        psi_h = psi if act_gd >= exp_gd else -psi
        psi_a = -psi_h

        dh = lam * psi_h
        da = lam * psi_a
        rh[0] += dh
        rh[1] += gamma * dh
        ra[1] += da
        ra[0] += gamma * da

    return {t: {"h": round(v[0], 3), "a": round(v[1], 3)} for t, v in ratings.items()}


def parse_league_payload(data: dict, season: str) -> dict:
    matches = data.get("matches") or []
    stats = {}
    finished = []
    upcoming = []

    def ensure_team(name: str):
        if name not in stats:
            stats[name] = {
                "team_name": name,
                "played": 0,
                "won": 0,
                "drawn": 0,
                "lost": 0,
                "gf": 0,
                "ga": 0,
                "pts": 0,
                "history": [],
            }
        return stats[name]

    for m in matches:
        t1 = m.get("team1")
        t2 = m.get("team2")
        dt = m.get("date") or ""
        tm = m.get("time") or ""
        if not t1 or not t2:
            continue
        sc = m.get("score") or {}
        if isinstance(sc, list):
            sc = {"ft": sc}
        ft = sc.get("ft")
        ht = sc.get("ht")
        rec = {
            "date": dt,
            "time": tm,
            "round": m.get("round") or "",
            "home": t1,
            "away": t2,
        }
        if isinstance(ft, list) and len(ft) == 2 and ft[0] is not None and ft[1] is not None:
            hg, ag = int(ft[0]), int(ft[1])
            rec["hg"] = hg
            rec["ag"] = ag
            if isinstance(ht, list) and len(ht) == 2 and ht[0] is not None and ht[1] is not None:
                rec["ht"] = f"{ht[0]}-{ht[1]}"
            finished.append(rec)

            h = ensure_team(t1)
            a = ensure_team(t2)
            h["played"] += 1
            a["played"] += 1
            h["gf"] += hg
            h["ga"] += ag
            a["gf"] += ag
            a["ga"] += hg
            if hg > ag:
                h["won"] += 1
                h["pts"] += 3
                a["lost"] += 1
                h["history"].append((dt, "W"))
                a["history"].append((dt, "L"))
            elif hg < ag:
                a["won"] += 1
                a["pts"] += 3
                h["lost"] += 1
                h["history"].append((dt, "L"))
                a["history"].append((dt, "W"))
            else:
                h["drawn"] += 1
                a["drawn"] += 1
                h["pts"] += 1
                a["pts"] += 1
                h["history"].append((dt, "D"))
                a["history"].append((dt, "D"))
        else:
            upcoming.append(rec)

    pi_ratings = compute_pi_ratings(finished)

    table = []
    for row in stats.values():
        row["gd"] = row["gf"] - row["ga"]
        hist = sorted(row["history"], key=lambda x: x[0])[-5:]
        row["form"] = "".join(x[1] for x in hist)
        del row["history"]
        table.append(row)

    table.sort(key=lambda r: (-r["pts"], -r["gd"], -r["gf"], r["team_name"]))
    for idx, r in enumerate(table, 1):
        r["position"] = idx

    finished.sort(key=lambda r: (r["date"], r["time"]), reverse=True)
    upcoming.sort(key=lambda r: (r["date"], r["time"]))

    return {
        "season": season,
        "name": data.get("name") or "",
        "standings": table,
        "recent": finished[:15],
        "upcoming": upcoming[:20],
        "piRatings": pi_ratings,
    }


def main():
    out_path = Path(__file__).resolve().parent.parent / "leagues_cache.json"
    result = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "openfootball/football.json (CC0 Public Domain)",
        "leagues": {},
        "piRatings": {},
    }

    for af_id, filename in LEAGUE_FILES.items():
        loaded = False
        for season in SEASONS:
            url = f"{BASE_URL}/{season}/{filename}"
            try:
                raw = fetch_json(url)
                parsed = parse_league_payload(raw, season)
                if parsed["standings"] or parsed["recent"] or parsed["upcoming"]:
                    result["piRatings"].update(parsed.get("piRatings") or {})
                    parsed.pop("piRatings", None)
                    result["leagues"][af_id] = parsed
                    print(
                        f"[OK] league {af_id} ({filename}, {season}): "
                        f"{len(parsed['standings'])} teams, {len(parsed['recent'])} recent, {len(parsed['upcoming'])} upcoming"
                    )
                    loaded = True
                    break
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    print(f"[WARN] {url} -> HTTP {e.code}", file=sys.stderr)
            except Exception as e:
                print(f"[WARN] {url} -> {e}", file=sys.stderr)
        if not loaded:
            print(f"[SKIP] league {af_id} ({filename}) not available", file=sys.stderr)

    out_path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(result['leagues'])} leagues and {len(result['piRatings'])} Pi-Ratings.")


if __name__ == "__main__":
    main()
