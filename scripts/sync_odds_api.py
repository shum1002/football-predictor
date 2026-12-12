#!/usr/bin/env python3
"""
从 The Odds API v4（免费层 500 credits/月）拉取主流欧洲联赛国际机构 1X2（h2h）均赔，
每次全量同步仅消耗 6 credits（6 个联赛 × 1 玩法 × 1 地区），每天跑 1 次约 180 credits/月，
输出为静态 JSON 文件 intl_odds_cache.json。
凭证通过环境变量 THE_ODDS_API_KEY 注入（GitHub Secrets），未配置时自动跳过不报错。
"""
import json
import os
import statistics
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_BASE = "https://api.the-odds-api.com/v4/sports"

# 精选 6 个高频主流联赛，严格控制免费额度（6 credits/次）
SPORTS = [
    "soccer_epl",
    "soccer_spain_la_liga",
    "soccer_italy_serie_a",
    "soccer_germany_bundesliga",
    "soccer_france_ligue_one",
    "soccer_uefa_champs_league",
]


def fetch_sport_odds(sport_key: str, api_key: str, timeout: int = 20):
    url = f"{API_BASE}/{sport_key}/odds/?apiKey={api_key}&regions=eu&markets=h2h&oddsFormat=decimal"
    req = urllib.request.Request(url, headers={"User-Agent": "football-predictor-sync/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_events(events: list, sport_key: str) -> list:
    out = []
    for ev in events or []:
        home = (ev.get("home_team") or "").strip()
        away = (ev.get("away_team") or "").strip()
        if not home or not away:
            continue
        hs, ds, aws, b_detail = [], [], [], []
        for bm in ev.get("bookmakers") or []:
            bm_title = (bm.get("title") or bm.get("key") or "")[:12]
            for mk in bm.get("markets") or []:
                if mk.get("key") != "h2h":
                    continue
                bh = bd = ba = None
                for oc in mk.get("outcomes") or []:
                    nm = (oc.get("name") or "").strip()
                    pr = oc.get("price")
                    if not isinstance(pr, (int, float)) or pr <= 1.0:
                        continue
                    if nm == home:
                        bh = float(pr); hs.append(bh)
                    elif nm == away:
                        ba = float(pr); aws.append(ba)
                    elif nm.lower() == "draw":
                        bd = float(pr); ds.append(bd)
                if bh and bd and ba and len(b_detail) < 6:
                    b_detail.append([bm_title, round(bh, 2), round(bd, 2), round(ba, 2)])
        if hs and ds and aws:
            # 计算各机构隐含概率的标准差（百分点），用于冷门预警雷达衡量机构分歧度
            def imp_std(arr):
                if len(arr) < 2:
                    return 0.0
                return statistics.pstdev([100.0 / x for x in arr])
            disp = round(max(imp_std(hs), imp_std(ds), imp_std(aws)), 2)
            med_odds = [
                round(statistics.median(hs), 2),
                round(statistics.median(ds), 2),
                round(statistics.median(aws), 2),
            ]
            out.append({
                "sport": sport_key,
                "commence": ev.get("commence_time") or "",
                "home": home,
                "away": away,
                "books": min(len(hs), len(ds), len(aws)),
                "disp": disp,
                "odds": med_odds,
                "booksDetail": b_detail,
            })
    return out


def main():
    api_key = (os.environ.get("THE_ODDS_API_KEY") or "").strip()
    if not api_key:
        print("[SKIP] THE_ODDS_API_KEY not set; skipping The Odds API sync.")
        return

    out_path = Path(__file__).resolve().parent.parent / "intl_odds_cache.json"
    prev_map = {}
    if out_path.exists():
        try:
            old_j = json.loads(out_path.read_text(encoding="utf-8"))
            for pm in (old_j.get("matches") or []):
                prev_map[(pm.get("home"), pm.get("away"))] = pm
        except Exception:
            pass
    now_ts = datetime.now(timezone.utc).timestamp()
    all_matches = []
    for sk in SPORTS:
        try:
            raw = fetch_sport_odds(sk, api_key)
            parsed = parse_events(raw, sk)
            for m in parsed:
                pm = prev_map.get((m["home"], m["away"])) or {}
                init_odds = pm.get("initOdds") or pm.get("odds") or m["odds"]
                m["initOdds"] = init_odds
                # Snapshot pre-1h odds once within 90 minutes of kickoff
                pre1h = pm.get("pre1hOdds")
                if not pre1h and m.get("commence"):
                    try:
                        ct = datetime.fromisoformat(m["commence"].replace("Z", "+00:00")).timestamp()
                        if 0 <= (ct - now_ts) <= 5400:
                            pre1h = m["odds"]
                    except Exception:
                        pass
                if pre1h:
                    m["pre1hOdds"] = pre1h
            all_matches.extend(parsed)
            print(f"[OK] {sk}: {len(parsed)} matches")
        except urllib.error.HTTPError as e:
            print(f"[WARN] {sk} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] {sk} -> {e}", file=sys.stderr)

    payload = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "The Odds API (EU 1X2 Median)",
        "matches": all_matches,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(all_matches)} matches.")


if __name__ == "__main__":
    main()
