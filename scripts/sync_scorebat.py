#!/usr/bin/env python3
"""
解析 ScoreBat 免费 Video Feed（需在 scorebat.com 注册免费 Developer 账号获取 token），
输出 scorebat_cache.json（{matches:[{home, away, date, competition, highlights:[{title, url}]}]}），
供比赛详情页「集锦」区补充。免费 Feed 只含视频集锦/直播嵌入，无比分数据。
凭证通过环境变量 SCOREBAT_TOKEN 注入，未配置时自动跳过不报错。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

FEED = "https://www.scorebat.com/video-api/v3/feed/?token="


def main():
    token = (os.environ.get("SCOREBAT_TOKEN") or "").strip()
    if not token:
        print("[SKIP] SCOREBAT_TOKEN not set; skipping ScoreBat feed sync.")
        return
    req = urllib.request.Request(FEED + token, headers={"User-Agent": "football-predictor-sync/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"[WARN] scorebat feed -> HTTP {e.code}", file=sys.stderr)
        return
    except Exception as e:
        print(f"[WARN] scorebat feed -> {e}", file=sys.stderr)
        return
    items = payload.get("response") or payload.get("data") or []
    out_matches = []
    for it in items:
        title = it.get("title") or ""
        # v3 feed 实测：homeTeam/awayTeam 为 {name, slug, id}，优先用之，标题拆分兜底
        home = ((it.get("homeTeam") or {}).get("name") or "").strip()
        away = ((it.get("awayTeam") or {}).get("name") or "").strip()
        if not (home and away) and " - " in title:
            home, away = [s.strip() for s in title.split(" - ", 1)]
        hls = []
        url = it.get("matchviewUrl") or it.get("url") or ""
        seen_hl = set()
        for v in (it.get("videos") or []):
            hl = {"title": v.get("title") or "观看集锦", "url": url}
            key = (hl["title"], hl["url"])
            if key not in seen_hl:
                seen_hl.add(key)
                hls.append(hl)
        if home and away and hls:
            out_matches.append({
                "home": home, "away": away,
                "date": str(it.get("date") or "")[:10],
                # v3 feed 实测：competition 为字符串（如 "GERMANY: National Cup"），兼容旧 dict 结构
                "competition": it.get("competition") if isinstance(it.get("competition"), str)
                else ((it.get("competition") or {}).get("name") or ""),
                "highlights": hls,
            })
    if not out_matches:
        print("[WARN] ScoreBat feed returned no usable items; cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "ScoreBat",
        "matches": out_matches,
    }
    out_path = Path(__file__).resolve().parent.parent / "scorebat_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: {len(out_matches)} matches with highlight links.")


if __name__ == "__main__":
    main()
