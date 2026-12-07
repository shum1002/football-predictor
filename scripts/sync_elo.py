#!/usr/bin/env python3
"""
从公开接口 Club Elo (http://api.clubelo.com/YYYY-MM-DD) 同步欧洲俱乐部最新 Elo 实力分，
输出为静态 JSON 文件 elo_cache.json，供前端泊松 + Dixon-Coles 模型做强弱修正。
无需 API Key，不改动 matches.json。
"""
import csv
import io
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path


def fetch_csv(date_str: str, timeout: int = 20) -> str:
    url = f"http://api.clubelo.com/{date_str}"
    req = urllib.request.Request(url, headers={"User-Agent": "football-predictor-sync/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")


def parse_elo_csv(csv_text: str) -> dict:
    reader = csv.DictReader(io.StringIO(csv_text))
    ratings = {}
    for row in reader:
        club = (row.get("Club") or "").strip()
        elo_raw = (row.get("Elo") or "").strip()
        if not club or not elo_raw:
            continue
        try:
            elo = round(float(elo_raw), 1)
        except ValueError:
            continue
        rank_raw = (row.get("Rank") or "").strip()
        rank = int(rank_raw) if rank_raw.isdigit() else None
        ratings[club] = {
            "elo": elo,
            "rank": rank,
            "country": (row.get("Country") or "").strip(),
        }
    return ratings


def main():
    out_path = Path(__file__).resolve().parent.parent / "elo_cache.json"
    now_utc = datetime.now(timezone.utc)
    ratings = {}
    used_date = ""

    for delta in (0, 1, 2):
        d = (now_utc - timedelta(days=delta)).strftime("%Y-%m-%d")
        try:
            txt = fetch_csv(d)
            parsed = parse_elo_csv(txt)
            if parsed:
                ratings = parsed
                used_date = d
                break
        except (urllib.error.URLError, Exception) as e:
            print(f"[WARN] Club Elo {d} -> {e}", file=sys.stderr)

    if not ratings:
        print("[ERROR] Failed to fetch Club Elo ratings.", file=sys.stderr)
        sys.exit(1)

    payload = {
        "updatedAt": f"{used_date} (UTC)",
        "source": "Club Elo (api.clubelo.com)",
        "ratings": ratings,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(ratings)} clubs (date {used_date}).")


if __name__ == "__main__":
    main()
