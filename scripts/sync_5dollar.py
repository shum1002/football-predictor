#!/usr/bin/env python3
"""
从 5DollarFootballAPI（免费层 60 次/小时，仅五大联赛，含 Bet365 全部盘口）同步
五大联赛近期/未来场次的 Bet365 1X2 赔率，输出 fivedollar_cache.json，
结构与 intl_odds_cache.json 对齐（{matches:[{home, away, date, odds:[主,平,客], book}]}），
供预测卡片作赔率补充。公开使用须署名「Football data by 5DollarFootballAPI」（前端已标注）。
凭证通过环境变量 FIVEDOLLAR_API_KEY 注入，未配置时自动跳过不报错。
注：基址按其公开文档 /v1 风格编写，鉴权头与端点路径待 Key 到位后首次运行核对。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_BASE = "https://5dollarfootballapi.com/v1"
FIXTURE_PATHS = ["/fixtures", "/matches", "/scores"]


def api_get(path: str, key: str, timeout: int = 20):
    req = urllib.request.Request(
        API_BASE + path,
        headers={"X-Api-Key": key, "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick_list(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for k in ("data", "fixtures", "matches", "results"):
            if isinstance(payload.get(k), list):
                return payload[k]
    return []


def find_1x2(it):
    """从一场 fixture 的赔率结构里找 Bet365 1X2（欧赔）三项。"""
    odds = it.get("odds") or it.get("markets") or {}
    seq = odds if isinstance(odds, list) else [odds]
    for node in seq:
        if not isinstance(node, dict):
            continue
        for key in ("1x2", "match_winner", "h2h", "european"):
            mk = node.get(key)
            if isinstance(mk, dict):
                vals = [mk.get("home") or mk.get("1"), mk.get("draw") or mk.get("x") or mk.get("X"),
                        mk.get("away") or mk.get("2")]
                if all(isinstance(v, (int, float)) and v > 1 for v in vals):
                    return [float(v) for v in vals]
            if isinstance(mk, list) and len(mk) >= 3:
                vals = [o.get("price") or o.get("odds") for o in mk[:3]]
                if all(isinstance(v, (int, float)) and v > 1 for v in vals):
                    return [float(v) for v in vals]
    return None


def main():
    key = (os.environ.get("FIVEDOLLAR_API_KEY") or "").strip()
    if not key:
        print("[SKIP] FIVEDOLLAR_API_KEY not set; skipping 5DollarFootballAPI sync.")
        return
    items = []
    for p in FIXTURE_PATHS:
        try:
            items = pick_list(api_get(p, key))
            if items:
                break
        except urllib.error.HTTPError as e:
            print(f"[WARN] {p} -> HTTP {e.code}", file=sys.stderr)
        except Exception as e:
            print(f"[WARN] {p} -> {e}", file=sys.stderr)
    out_matches = []
    for it in items:
        home = (it.get("home_team") or it.get("homeTeam") or it.get("home") or "")
        away = (it.get("away_team") or it.get("awayTeam") or it.get("away") or "")
        if isinstance(home, dict):
            home = home.get("name") or ""
        if isinstance(away, dict):
            away = away.get("name") or ""
        odds = find_1x2(it)
        if not home or not away or not odds:
            continue
        out_matches.append({
            "home": home, "away": away,
            "date": str(it.get("date") or it.get("kickoff") or "")[:10],
            "odds": odds, "book": "Bet365", "books": 1,
        })
    if not out_matches:
        print("[WARN] 5DollarFootballAPI returned no usable 1X2 odds; cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "5DollarFootballAPI (Bet365)",
        "attribution": "Football data by 5DollarFootballAPI",
        "matches": out_matches,
    }
    out_path = Path(__file__).resolve().parent.parent / "fivedollar_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: {len(out_matches)} matches with Bet365 1X2 odds.")


if __name__ == "__main__":
    main()
