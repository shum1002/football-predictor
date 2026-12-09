#!/usr/bin/env python3
"""
Football Charts（football-charts.com）公开 REST API：免 Key 层 25 次/日/IP
（免费 Key 200 次/日，需邮箱注册，未注册前只用免 Key 层）。
拉主要联赛未来赛程（含其公开基线模型 Dixon-Coles 概率）做两件事：
  1) 对 matches.json 竞彩赛程做交叉核对（checked/matched，结构同 sportscore_cache）；
  2) 概率随 fixtures 一并缓存，供预测卡展示「外部模型概率」对照（仅展示，不改本站 λ）。
免费层条款：个人用途 + 必须署名 "Data by football-charts.com"（前端已挂）。
注意请求预算：当前 8 个联赛 = 8 次/运行，不要随意扩增联赛数（免 Key 上限 25/日/IP）。
文档：https://www.football-charts.com/developers
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://api.football-charts.com/api/v1"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
LEAGUES = ["premier", "cha", "spain1", "italy1", "germany1", "france1", "brazil1", "usa1"]


def get(path):
    req = urllib.request.Request(f"{BASE}{path}", headers=UA)
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode("utf-8"))


def probs_of(m):
    mp = m.get("model_predictions") or {}
    for src in (mp.get("dc_v2") or {}, mp.get("dc_base") or {}):
        cal = src.get("calibrated") or {}
        if all(k in cal for k in ("home", "draw", "away")):
            return cal["home"], cal["draw"], cal["away"]
    raw = ((mp.get("dc_v2") or {}).get("raw") or {})
    if all(k in raw for k in ("home", "draw", "away")):
        return raw["home"], raw["draw"], raw["away"]
    return None


def main():
    fixtures, remote = [], set()
    for code in LEAGUES:
        try:
            j = get(f"/leagues/{code}/fixtures/")
        except Exception as e:
            print(f"[WARN] footballcharts {code} -> {e}", file=sys.stderr)
            continue
        for m in j.get("matches") or []:
            h, a = m.get("home_team") or "", m.get("away_team") or ""
            if not h or not a:
                continue
            remote.add((norm(h), norm(a)))
            p = probs_of(m)
            fx = {"date": m.get("match_date"), "league": m.get("real_league_name") or code,
                  "home": h, "away": a, "status": m.get("status")}
            if p:
                fx.update({"probHome": round(p[0], 4), "probDraw": round(p[1], 4),
                           "probAway": round(p[2], 4)})
            fixtures.append(fx)
    if not fixtures:
        print("[WARN] footballcharts: no fixtures fetched, cache not written", file=sys.stderr)
        return
    pairs = jc_pairs()
    hit = {(h, a) for (h, a) in pairs
           if any((h in rh or rh in h) and (a in ra or ra in a) for rh, ra in remote)}
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Football Charts",
        "attribution": "Data by football-charts.com",
        "checked": len(pairs), "matched": len(hit),
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
        "fixtures": fixtures,
    }
    p = ROOT / "footballcharts_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(hit)}, fixtures {len(fixtures)}.")


if __name__ == "__main__":
    main()
