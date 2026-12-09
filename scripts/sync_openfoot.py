#!/usr/bin/env python3
"""
OpenFoot API（https://openfootapi.com，免费 Starter 档 5,000 次/月、60 次/分，超额 429 不扣费）。
用其当日比赛 feed 对 matches.json 竞彩赛程做交叉核对，并拉主要联赛积分榜
（含近 15 场赛果/后续赛程）作 openLeague 兜底，写 openfoot_cache.json
（核对结构与 sportscore_cache.json 兼容；积分榜段结构与 sportmonks_cache.json 兼容）。
免费档仅调用公开端点：/v1/matches、/v1/competitions、/v1/standings、/v1/search；
事件/阵容/xG/赔率为付费端点，不调用。
凭证通过环境变量 OPENFOOT_API_KEY 注入，未配置时自动跳过不报错。
单次运行约 120 次调用（核对 ~3 + 39 联赛 × 3），注意月额度。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://openfootapi.com"

# OpenFoot competition id -> 本站 AF 联赛 id（仅映射名称/国家无歧义且有积分榜的联赛；
# 杯赛无 standings 不映射；Primera División/Premier League 等多国同名小联赛不映射）
COMP2AF = {
    "comp_premier_league_eng": 39,      # 英超 Premier League
    "comp_championship_eng": 40,        # 英冠 Championship
    "comp_league_one_eng": 41,          # 英甲 League One
    "comp_league_two_eng": 42,          # 英乙 League Two
    "comp_ligue_1_fr": 61,              # 法甲 Ligue 1
    "comp_ligue_2_fr": 62,              # 法乙 Ligue 2
    "comp_brasileirao_bra": 71,         # 巴甲 Série A
    "comp_serie_b_bra": 72,             # 巴乙 Série B
    "comp_bundesliga_de": 78,           # 德甲 Bundesliga
    "comp_2_bundesliga_de": 79,         # 德乙 2. Bundesliga
    "comp_eredivisie_nl": 88,           # 荷甲 Eredivisie
    "comp_eerste_divisie_nl": 89,       # 荷乙 Eerste Divisie
    "comp_primeira_liga_pt": 94,        # 葡超 Primeira Liga
    "comp_segunda_liga_pt": 95,         # 葡甲 Liga Portugal 2
    "comp_j1_league_jpn": 98,           # 日职联 J1 League
    "comp_j2_league_jpn": 99,           # 日职乙 J2 League
    "comp_eliteserien_nor": 103,        # 挪超 Eliteserien
    "comp_ekstraklasa_pol": 106,        # 波兰甲 Ekstraklasa
    "comp_allsvenskan_swe": 113,        # 瑞典超 Allsvenskan
    "comp_superliga_dnk": 119,          # 丹超 Danish Superliga
    "comp_liga_profesional_arg": 128,   # 阿甲 Liga Profesional
    "comp_serie_a_it": 135,             # 意甲 Serie A
    "comp_serie_b_it": 136,             # 意乙 Serie B
    "comp_laliga_es": 140,              # 西甲 La Liga
    "comp_segunda_es": 141,             # 西乙 Segunda División
    "comp_pro_league_be": 144,          # 比甲 Pro League (Jupiler)
    "comp_chinese_super_league_chn": 169,  # 中超 Chinese Super League
    "comp_scottish_prem_sco": 179,      # 苏超 Scottish Premiership
    "comp_a_league_aus": 188,           # 澳超 A-League Men
    "comp_super_league_grc": 197,       # 希超 Super League (Greece)
    "comp_super_lig_tr": 203,           # 土超 Süper Lig
    "comp_super_league_sui": 207,       # 瑞士超 Swiss Super League
    "comp_bundesliga_aut": 218,         # 奥甲 Austrian Bundesliga
    "comp_veikkausliiga_fin": 244,      # 芬超 Veikkausliiga
    "comp_mls_usa": 253,                # 美职联 MLS
    "comp_liga_mx_mex": 262,            # 墨超 Liga MX
    "comp_k_league_1_kor": 292,         # 韩K联 K League 1
    "comp_saudi_pro_league_sau": 307,   # 沙特联 Saudi Pro League
    "comp_czech_first_league_cze": 345,  # 捷克甲 Czech First League
}


def api_get(path, key, timeout=25):
    req = urllib.request.Request(
        f"{BASE}{path}",
        headers={"Authorization": f"Bearer {key}", "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def paged(path, key, max_pages=3):
    """跟随 next_cursor 拉取（每页 50 条），最多 max_pages 页。"""
    out, cursor = [], None
    for _ in range(max_pages):
        p = path + (("&" if "?" in path else "?") + f"cursor={cursor}" if cursor else "")
        j = api_get(p, key)
        out.extend(j.get("data") or [])
        cursor = ((j.get("meta") or {}).get("pagination") or {}).get("next_cursor")
        if not cursor:
            break
    return out


def utc_dates_for_jc():
    """由 matches.json 各销售日场次的北京时间 kickoff 推导需查询的 UTC 日期集合。"""
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    days = [(mj.get("salesDate"), mj.get("matches") or [])]
    days += [(d.get("salesDate"), d.get("matches") or []) for d in mj.get("upcomingDays") or []]
    dates = set()
    for sales, games in days:
        if not sales:
            continue
        sy, sm = int(sales[:4]), int(sales[5:7])
        for g in games:
            ko = (g.get("kickoff") or "").strip()
            if len(ko) < 11:
                continue
            try:
                mm, dd = int(ko[:2]), int(ko[3:5])
                hh, mi = int(ko[6:8]), int(ko[9:11])
            except ValueError:
                continue
            yr = sy + 1 if (sm == 12 and mm == 1) else sy
            bj = datetime(yr, mm, dd, hh, mi, tzinfo=timezone(timedelta(hours=8)))
            dates.add(bj.astimezone(timezone.utc).strftime("%Y-%m-%d"))
    return sorted(dates)


def fx_row(m, done):
    ko = m.get("kickoffAt") or ""
    sc = m.get("score") or {}
    row = {
        "date": ko[:10],
        "time": ko[11:16],
        "round": (m.get("round") or "").replace("Round ", "R"),
        "home": (m.get("homeTeam") or {}).get("name") or "",
        "away": (m.get("awayTeam") or {}).get("name") or "",
    }
    if done:
        row["hg"], row["ag"] = sc.get("home"), sc.get("away")
    return row


def main():
    key = (os.environ.get("OPENFOOT_API_KEY") or "").strip()
    if not key:
        print("[SKIP] OPENFOOT_API_KEY not set; skipping OpenFoot sync.")
        return
    try:
        comps = api_get("/v1/competitions", key).get("data") or []
    except Exception as e:
        print(f"[WARN] openfoot competitions -> {e}", file=sys.stderr)
        comps = []
    comp_name = {c.get("id"): c.get("name") or "" for c in comps}

    # ---- 竞彩交叉核对 ----
    remote = []
    for d in utc_dates_for_jc():
        try:
            remote.extend(paged(f"/v1/matches?date={d}", key))
        except urllib.error.HTTPError as e:
            print(f"[WARN] openfoot matches {d} -> HTTP {e.code}", file=sys.stderr)
            if e.code == 429:
                break
        except Exception as e:
            print(f"[WARN] openfoot matches {d} -> {e}", file=sys.stderr)
        time.sleep(0.2)
    remote_pairs = []
    for m in remote:
        h = (m.get("homeTeam") or {}).get("name") or ""
        a = (m.get("awayTeam") or {}).get("name") or ""
        if h and a:
            sc = m.get("score") or {}
            remote_pairs.append((norm(h), norm(a), {
                "home": h, "away": a,
                "league": comp_name.get(m.get("competitionId")) or m.get("competitionId") or "",
                "score": (f"{sc.get('home')}:{sc.get('away')}"
                          if sc.get("home") is not None and sc.get("away") is not None else None),
                "status": m.get("status") or "",
            }))
    pairs = jc_pairs()
    hit, matched_list, seen = set(), [], set()
    for (h, a) in pairs:
        for rh, ra, entry in remote_pairs:
            if (h in rh or rh in h) and (a in ra or ra in a):
                hit.add((h, a))
                k = (entry["home"], entry["away"], entry["league"])
                if k not in seen:
                    seen.add(k)
                    matched_list.append(entry)
                break

    # ---- 主要联赛积分榜 + 近期赛果/后续赛程 ----
    leagues = {}
    for cid, afid in COMP2AF.items():
        try:
            sj = api_get(f"/v1/standings?competition={cid}", key)
            table = ((sj.get("data") or {}).get("table")) or []
            if not table:
                continue
            standings = []
            for r in table:
                t = r.get("total") or {}
                standings.append({
                    "position": r.get("position"),
                    "team_name": (r.get("team") or {}).get("name") or "",
                    "played": t.get("played"), "won": t.get("won"),
                    "drawn": t.get("drawn"), "lost": t.get("lost"),
                    "gf": t.get("goalsFor"), "ga": t.get("goalsAgainst"),
                    "gd": t.get("goalDifference"), "pts": t.get("points"),
                    "form": "".join(x for x in (r.get("form") or []) if x in "WDL"),
                })
            recent, upcoming = [], []
            try:
                fin = paged(f"/v1/matches?competition={cid}&status=finished", key, max_pages=1)
                fin.sort(key=lambda m: m.get("kickoffAt") or "", reverse=True)
                recent = [fx_row(m, True) for m in fin[:15]
                          if (m.get("score") or {}).get("home") is not None]
                sch = paged(f"/v1/matches?competition={cid}&status=scheduled", key, max_pages=1)
                sch.sort(key=lambda m: m.get("kickoffAt") or "")
                upcoming = [fx_row(m, False) for m in sch[:15]]
            except Exception as e:
                print(f"[WARN] openfoot fixtures {cid} -> {e}", file=sys.stderr)
            leagues[str(afid)] = {
                "season": (sj.get("data") or {}).get("season") or "",
                "name": comp_name.get(cid) or cid,
                "standings": standings, "recent": recent, "upcoming": upcoming,
            }
        except urllib.error.HTTPError as e:
            print(f"[WARN] openfoot standings {cid} -> HTTP {e.code}", file=sys.stderr)
            if e.code == 429:
                break
        except Exception as e:
            print(f"[WARN] openfoot standings {cid} -> {e}", file=sys.stderr)
        time.sleep(0.2)

    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "OpenFoot",
        "checked": len(pairs), "matched": len(hit),
        "matches": matched_list,
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
        "leagues": leagues,
    }
    p = ROOT / "openfoot_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(hit)}, leagues {len(leagues)}.")


if __name__ == "__main__":
    main()
