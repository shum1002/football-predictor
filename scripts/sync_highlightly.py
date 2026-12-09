#!/usr/bin/env python3
"""
从 Highlightly / All Sports API（经 RapidAPI，免费 100 次/天，950+ 联赛）同步近两日
比赛的集锦链接，输出 highlightly_cache.json（{matches:[{home, away, date, highlights:[{title, url}]}]}），
供比赛详情页「集锦」区补充（与 BSD 自带集锦合并展示）。
凭证通过环境变量 RAPIDAPI_KEY 注入，未配置时自动跳过不报错。
注：RapidAPI 主机名/端点待 Key 到位后首次运行核对（RAPID_HOST 与 PATHS）。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

RAPID_HOST = "football-highlights-api.p.rapidapi.com"
PATHS = ["/highlights", "/football/highlights", "/matches/highlights"]


def api_get(path, key, timeout=25):
    req = urllib.request.Request(
        f"https://{RAPID_HOST}{path}",
        headers={"X-RapidAPI-Key": key, "X-RapidAPI-Host": RAPID_HOST,
                 "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick_list(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for k in ("data", "response", "highlights", "matches"):
            if isinstance(payload.get(k), list):
                return payload[k]
    return []


def main():
    key = (os.environ.get("RAPIDAPI_KEY") or "").strip()
    if not key:
        print("[SKIP] RAPIDAPI_KEY not set; skipping Highlightly sync.")
        return
    out_matches = []
    for delta in (0, -1):
        day = (datetime.now(timezone.utc) + timedelta(days=delta)).strftime("%Y-%m-%d")
        items = []
        for p in PATHS:
            try:
                items = pick_list(api_get(f"{p}?date={day}", key))
                if items:
                    break
            except urllib.error.HTTPError as e:
                print(f"[WARN] {p} -> HTTP {e.code}", file=sys.stderr)
            except Exception as e:
                print(f"[WARN] {p} -> {e}", file=sys.stderr)
        for it in items:
            home = it.get("home_team") or it.get("homeTeam") or it.get("home") or ""
            away = it.get("away_team") or it.get("awayTeam") or it.get("away") or ""
            if isinstance(home, dict):
                home = home.get("name") or ""
            if isinstance(away, dict):
                away = away.get("name") or ""
            hls = []
            for hl in (it.get("highlights") or it.get("videos") or []):
                url = hl.get("url") or hl.get("embed") or hl.get("link") or ""
                if url:
                    hls.append({"title": hl.get("title") or "观看集锦", "url": url})
            if home and away and hls:
                out_matches.append({"home": home, "away": away, "date": day, "highlights": hls})
    if not out_matches:
        print("[WARN] Highlightly returned no highlights; cache not written.")
        return
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Highlightly (RapidAPI)",
        "matches": out_matches,
    }
    out_path = Path(__file__).resolve().parent.parent / "highlightly_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: {len(out_matches)} matches with highlights.")


if __name__ == "__main__":
    main()
