#!/usr/bin/env python3
"""
同步欧洲俱乐部最新 Club Elo 实力分，输出静态 JSON elo_cache.json，
供前端泊松 + Dixon-Coles 模型做强弱修正。无需 API Key，不改动 matches.json。

数据源（2026-12 更新）：Club Elo 旧 CSV 接口 api.clubelo.com/{YYYY-MM-DD}
已于 2026-09 前后停用（官方转入需认证的新 API，注册未开放；多方核查一致，
见 withqwerty/football-docs）。本脚本先试旧接口（若恢复可直接用），
失败则改从 clubelo.com 各国家页内嵌的 eloData 排名表收割当前评分
（页面服务端渲染数据，字段：全球排名 / 俱乐部 / Elo）。
"""
import csv
import io
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}


def http_get(url: str, timeout: int = 40) -> str:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def fetch_csv(date_str: str, timeout: int = 20) -> str:
    return http_get(f"http://api.clubelo.com/{date_str}", timeout)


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


ROW_RE = re.compile(
    r"<small>\s*(\d+)\s*</small><a href=\"/([A-Za-z0-9\-]+)\">([^<]+)<span[^>]*></span></a></td>',\s*'(\d+)'"
)


FOLD_MAP = {"ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d", "ł": "l",
            "þ": "th", "ð": "d", "ı": "i", "ŋ": "n"}


def ascii_fold(s: str) -> str:
    import unicodedata
    s = "".join(FOLD_MAP.get(c, c) for c in s)
    return "".join(c for c in unicodedata.normalize("NFKD", s)
                   if not unicodedata.combining(c))


def parse_country_page(html: str, country: str) -> dict:
    """从 clubelo.com/{CC} 页面内嵌 eloData 提取该国全部俱乐部当前 Elo。

    同名俱乐部跨国冲突时保留 Elo 更高者（如 Liverpool 取英格兰而非乌拉圭）；
    另以 slug（如 Inter vs Internazionale）与 ASCII 折叠名（如 Bodo/Glimt
    vs Bodø/Glimt）各存一份别名键，保证前端 lookupElo 命中。
    """
    start = html.find("eloData = ")
    if start < 0:
        return {}
    seg = html[start:start + 600000]
    out = {}
    for rank, slug, name, elo in ROW_RE.findall(seg):
        name = name.strip()
        info = {"elo": float(elo), "rank": int(rank), "country": country, "slug": slug}
        keys = {name, slug}
        folded = ascii_fold(name)
        if folded != name:
            keys.add(folded)
        for k in keys:
            if k not in out or out[k]["elo"] < info["elo"]:
                out[k] = info
    return out


def harvest_from_site() -> dict:
    home = http_get("https://clubelo.com/")
    confed = {"AFC", "CAF", "UEFA", "OFC"}  # 洲级页非国家页，跳过以免 country 标错
    codes = sorted(set(re.findall(r'href="/([A-Z]{3})"', home)) - confed)
    ratings = {}
    for code in codes:
        try:
            html = http_get(f"https://clubelo.com/{code}")
        except Exception as e:
            print(f"[WARN] clubelo.com/{code} -> {e}", file=sys.stderr)
            continue
        for k, v in parse_country_page(html, code).items():
            if k not in ratings or ratings[k]["elo"] < v["elo"]:
                ratings[k] = v
    return ratings


def main():
    out_path = Path(__file__).resolve().parent.parent / "elo_cache.json"
    now_utc = datetime.now(timezone.utc)
    ratings = {}
    used = ""

    for delta in (0, 1, 2):
        d = (now_utc - timedelta(days=delta)).strftime("%Y-%m-%d")
        try:
            parsed = parse_elo_csv(fetch_csv(d))
            if parsed:
                ratings, used = parsed, f"{d} (UTC, api.clubelo.com)"
                break
        except Exception as e:
            print(f"[WARN] Club Elo API {d} -> {e}", file=sys.stderr)

    if not ratings:
        print("[INFO] CSV API unavailable, harvesting clubelo.com pages...", file=sys.stderr)
        ratings = harvest_from_site()
        used = now_utc.strftime("%Y-%m-%d") + " (UTC, clubelo.com)"

    if not ratings:
        print("[ERROR] Failed to fetch Club Elo ratings.", file=sys.stderr)
        sys.exit(1)

    payload = {
        "updatedAt": used,
        "source": "Club Elo (clubelo.com)",
        "ratings": ratings,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(ratings)} clubs ({used}).")


if __name__ == "__main__":
    main()
