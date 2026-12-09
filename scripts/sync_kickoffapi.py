#!/usr/bin/env python3
"""
用 KickoffAPI（免费 Hobby 100 次/天，1,245 联赛）对 matches.json 的竞彩赛程做低频交叉核对，
结果写 kickoff_cache.json（{checked, matched, mismatches}），前端竞猜页只展示核对摘要。
免费档须署名「Powered by KickoffAPI」（前端核对摘要处已标注）。
凭证通过环境变量 KICKOFF_API_KEY 注入，未配置时自动跳过不报错。
注：端点路径待 Key 到位后首次运行核对（FIXTURE_PATHS 顺序尝试）。
"""
import json
import os
import sys
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASES = ["https://api.kickoffapi.com/v1", "https://kickoffapi.com/api/v1"]
FIXTURE_PATHS = ["/fixtures", "/matches"]


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return "".join(ch for ch in s.lower() if ch.isalnum())


def api_get(base, path, key, timeout=20):
    req = urllib.request.Request(
        base + path,
        headers={"X-Api-Key": key, "Authorization": f"Bearer {key}",
                 "User-Agent": "football-predictor-sync/1.0"},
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


def jc_pairs():
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    pairs = set()
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    cn2en = {}
    import re
    for cn, en in re.findall(r'"([\u4e00-\u9fa5][^"]*)":\s*"([A-Za-z][^"]*)"', html):
        cn2en.setdefault(cn, en)
    for g in groups:
        h, a = g.get("home"), g.get("away")
        if h and a:
            pairs.add((norm(cn2en.get(h, h)), norm(cn2en.get(a, a))))
    return pairs


def main():
    key = (os.environ.get("KICKOFF_API_KEY") or "").strip()
    if not key:
        print("[SKIP] KICKOFF_API_KEY not set; skipping KickoffAPI cross-check.")
        return
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    items = []
    for base in API_BASES:
        for p in FIXTURE_PATHS:
            try:
                items = pick_list(api_get(base, f"{p}?date={today}", key))
                if items:
                    break
            except Exception as e:
                print(f"[WARN] {base}{p} -> {e}", file=sys.stderr)
        if items:
            break
    if not items:
        print("[WARN] KickoffAPI returned no fixtures; cache not written.")
        return
    remote = set()
    for it in items:
        h = it.get("home_team") or it.get("homeTeam") or it.get("home") or ""
        a = it.get("away_team") or it.get("awayTeam") or it.get("away") or ""
        if isinstance(h, dict):
            h = h.get("name") or ""
        if isinstance(a, dict):
            a = a.get("name") or ""
        if h and a:
            remote.add((norm(h), norm(a)))
    pairs = jc_pairs()
    hit = {(h, a) for (h, a) in pairs
           if any(h in rh or rh in h for rh, ra in remote if ra == a or a in ra or ra in a)}
    mismatches = [{"home": h, "away": a} for (h, a) in sorted(pairs - hit)][:20]
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "KickoffAPI",
        "attribution": "Powered by KickoffAPI",
        "checked": len(pairs), "matched": len(hit), "mismatches": mismatches,
    }
    out_path = ROOT / "kickoff_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: checked {len(pairs)}, matched {len(hit)}.")


if __name__ == "__main__":
    main()
