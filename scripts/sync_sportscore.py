#!/usr/bin/env python3
"""
SportScore 官方开发者接口（免 Key、无需注册；免费永久，约 10,000 次/24h/IP；
使用条件：页面可见处带 "Powered by SportScore" 署名链接，前端交叉核对行已挂）。
用其实时/近期比赛 feed 对 matches.json 竞彩赛程做交叉核对，并附带能解析的
欧战/世界杯积分榜快照，写 sportscore_cache.json（核对结构同 kickoff_cache.json）。
文档：https://sportscore.com/developers/
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://sportscore.com/api/widget"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
SRC = "src=football-predictor"


def get(path):
    req = urllib.request.Request(f"{BASE}{path}", headers=UA)
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    try:
        feed = get(f"/matches/?sport=football&limit=50&{SRC}")
    except Exception as e:
        print(f"[WARN] sportscore matches -> {e}", file=sys.stderr)
        return
    remote = set()
    for m in feed.get("matches") or []:
        h, a = m.get("home") or "", m.get("away") or ""
        if h and a:
            remote.add((norm(h), norm(a)))
    pairs = jc_pairs()
    hit = {(h, a) for (h, a) in pairs
           if any((h in rh or rh in h) and (a in ra or ra in a) for rh, ra in remote)}
    standings = {}
    for slug in ("uefa-champions-league", "uefa-europa-league", "fifa-world-cup"):
        try:
            j = get(f"/standings/?sport=football&slug={slug}&{SRC}")
            if j.get("competition"):
                standings[slug] = j
        except Exception:
            pass
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SportScore",
        "checked": len(pairs), "matched": len(hit),
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
        "standings": standings,
    }
    p = ROOT / "sportscore_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(hit)}, standings {list(standings)}.")


if __name__ == "__main__":
    main()
