#!/usr/bin/env python3
"""
Football Charts（football-charts.com）REST API：Key 层（200 次/日，全 98 联赛）。
Key 从 env FOOTBALLCHARTS_API_KEY 注入（Authorization: Bearer），绝不落文件；
无 Key 时自动回退免 Key 层（25 次/日/IP，仅拉 TIER_A 前 8 个联赛）。
拉主要联赛未来赛程（含其公开基线模型 Dixon-Coles 概率）做两件事：
  1) 对 matches.json 竞彩赛程做交叉核对（checked/matched，结构同 sportscore_cache）；
  2) 概率随 fixtures 一并缓存，供预测卡展示「外部模型概率」对照（仅展示，不改本站 λ）。
条款：个人用途 + 必须署名 "Data by football-charts.com"（前端已挂）。
预算保护：单次运行调用上限 MAX_CALLS（默认 130），且实时读取 x-ratelimit-remaining，
剩余 <= 10 时停止拉取（优先保证 TIER_A 先行）。注意：该站无欧冠/欧联杯赛数据，
竞彩欧洲杯赛场次核对不上属已知覆盖缺口，不要为此误报异常。
文档：https://www.football-charts.com/developers
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://api.football-charts.com/api/v1"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
MAX_CALLS = int(os.environ.get("FOOTBALLCHARTS_MAX_CALLS", "130"))
MIN_REMAINING = 10

# 站内主要联赛优先：五大联赛+次级、欧冠欧联常客联赛、荷葡土苏奥瑞丹挪瑞波捷希、
# 日韩中澳美巴沙等竞彩常见联赛（该站无欧战杯赛 code，故不在列）。
TIER_A = [
    "premier", "cha", "eng1", "eng2",
    "spain1", "spain2", "italy1", "italy2",
    "germany1", "germany2", "france1", "france2",
    "holland1", "holland2", "portugal1", "portugal2",
    "belgium1", "turkey1", "scot-premier",
    "austria1", "swiss1", "denmark1", "norway", "sweden1",
    "poland1", "czech1", "greece1", "russia",
    "china", "japan1", "japan2", "korea1", "korea2",
    "usa1", "brazil1", "brazil2", "australia", "saudi1",
]
TIER_B = [
    "austria2", "belgium2", "scot-champ", "scot1",
    "denmark2", "finland1", "finland2", "ireland1",
    "romania1", "serbia1", "slovakia1", "slovenia1",
    "hungary1", "bulgaria1", "egypt", "morocco",
    "india1", "thai1", "estonia", "latvia", "lithuania",
    "germany3", "holland3", "turkey2", "sweden2", "swiss2",
    "saudi2", "azer", "kuwait", "national",
]
# 免 Key 回退层沿用 v65 的 8 联赛（25 次/日/IP 预算内）
FREE_LEAGUES = ["premier", "cha", "spain1", "italy1", "germany1", "france1", "brazil1", "usa1"]

_state = {"calls": 0, "remaining": None}


def get(path):
    headers = dict(UA)
    key = os.environ.get("FOOTBALLCHARTS_API_KEY")
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(f"{BASE}{path}", headers=headers)
    with urllib.request.urlopen(req, timeout=25) as r:
        _state["calls"] += 1
        rem = r.headers.get("x-ratelimit-remaining")
        if rem is not None:
            try:
                _state["remaining"] = int(rem)
            except ValueError:
                pass
        return json.loads(r.read().decode("utf-8"))


def budget_left():
    if _state["calls"] >= MAX_CALLS:
        return False
    if _state["remaining"] is not None and _state["remaining"] <= MIN_REMAINING:
        return False
    return True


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
    keyed = bool(os.environ.get("FOOTBALLCHARTS_API_KEY"))
    leagues = (TIER_A + TIER_B) if keyed else FREE_LEAGUES
    fixtures, remote, covered = [], set(), []
    for code in leagues:
        if not budget_left():
            print(f"[INFO] footballcharts: budget guard hit after {_state['calls']} calls "
                  f"(remaining={_state['remaining']}), stop fetching", file=sys.stderr)
            break
        try:
            j = get(f"/leagues/{code}/fixtures/")
        except urllib.error.HTTPError as e:
            if e.code == 429:
                print("[WARN] footballcharts: 429 rate limited, stop fetching", file=sys.stderr)
                break
            print(f"[WARN] footballcharts {code} -> {e}", file=sys.stderr)
            continue
        except Exception as e:
            print(f"[WARN] footballcharts {code} -> {e}", file=sys.stderr)
            continue
        covered.append(code)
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
        "keyLayer": keyed,
        "leaguesCovered": len(covered),
        "apiCalls": _state["calls"],
        "checked": len(pairs), "matched": len(hit),
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
        "fixtures": fixtures,
    }
    p = ROOT / "footballcharts_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: leagues {len(covered)}, calls {_state['calls']}, "
          f"checked {len(pairs)}, matched {len(hit)}, fixtures {len(fixtures)}.")


if __name__ == "__main__":
    main()
