#!/usr/bin/env python3
"""
Bet Better（betbetter.world）开放模型 feed：免 Key、无需注册，CC BY 4.0
（可商用，须署名）。其 feed 只发布自有模型输出（胜率/公平赔率），明确不含
任何博彩公司赔率（其赔率上游许可不许再分发，只发布衍生模型结果）。
拉足球 predicted-scores（各联赛近几场带 home_win_prob 的行），写
betbetter_cache.json，供预测卡展示第二个外部模型的主胜率对照（仅展示，不改本站 λ）。
文档：https://betbetter.world/api/
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = "https://betbetter.world/predicted-scores/soccer?format=json"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}


def main():
    try:
        req = urllib.request.Request(URL, headers=UA)
        with urllib.request.urlopen(req, timeout=25) as r:
            j = json.loads(r.read().decode("utf-8"))
    except Exception as e:
        print(f"[WARN] betbetter -> {e}", file=sys.stderr)
        return
    matches = []
    for g in j.get("games") or []:
        p = g.get("home_win_prob")
        h, a = g.get("home_team") or "", g.get("away_team") or ""
        if p is None or not h or not a:
            continue
        matches.append({"date": g.get("date_utc"), "home": h, "away": a,
                        "homeWinProb": round(float(p), 4)})
    if not matches:
        print("[WARN] betbetter: no rows with home_win_prob, cache not written", file=sys.stderr)
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Bet Better",
        "licence": "CC BY 4.0",
        "attribution": "Bet Better — https://betbetter.world",
        "matches": matches,
    }
    p = ROOT / "betbetter_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: {len(matches)} matches with home_win_prob.")


if __name__ == "__main__":
    main()
