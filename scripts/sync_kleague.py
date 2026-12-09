#!/usr/bin/env python3
"""
同步 thesportswave（GOLMUN TV）公开接口的 K 联赛积分榜（免 Key、无需注册；
数据来自 kleague.com 官方记录页；使用条件：署名链接，前端联赛页已挂）。
输出 kleague_cache.json，结构与 football_data_cache.json 的 leagues 一致
（键为 API-Football 联赛 id：292=K League 1、293=K League 2），
供 openLeague 在 BSD/主缓存未命中时兜底渲染。
接口：https://thesportswave.net/api/public/v1/standings/kleague{1,2}
"""
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
SRC = {"kleague1": "292", "kleague2": "293"}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    leagues = {}
    updated = None
    for slug, lid in SRC.items():
        try:
            j = get(f"https://thesportswave.net/api/public/v1/standings/{slug}")
        except Exception as e:
            print(f"[WARN] {slug} -> {e}")
            continue
        rows = []
        pos = 0
        for tbl in j.get("tables") or []:
            for r in tbl.get("rows") or []:
                pos += 1
                rows.append({
                    "position": pos,
                    "team_name": r.get("team") or "",
                    "played": r.get("played"), "won": r.get("won"),
                    "drawn": r.get("drawn"), "lost": r.get("lost"),
                    "gf": r.get("goals_for"), "ga": r.get("goals_against"),
                    "gd": r.get("goal_difference"), "pts": r.get("points"),
                    "form": "",
                })
        if rows:
            leagues[lid] = {"season": str(j.get("season") or ""), "name": j.get("name") or "",
                            "standings": rows, "recent": [], "upcoming": []}
            updated = j.get("updated_at") or updated
    if not leagues:
        print("[WARN] no K League data; cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "GOLMUN TV (thesportswave) / kleague.com",
        "sourceUpdatedAt": updated,
        "leagues": leagues,
    }
    p = ROOT / "kleague_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: " + ", ".join(f"{k}:{len(v['standings'])} rows" for k, v in leagues.items()))


if __name__ == "__main__":
    main()
