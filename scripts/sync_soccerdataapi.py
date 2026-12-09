#!/usr/bin/env python3
"""
用 SoccerDataAPI（免费 75 次/天）对 matches.json 的竞彩赛程做低频交叉核对兜底，
结果写 soccerdataapi_cache.json（结构同 kickoff_cache.json）。
鉴权：auth_token 查询参数（官方文档 https://www.soccerdataapi.com/docs/ ，基址 https://api.soccerdataapi.com）。
凭证通过环境变量 SOCCERDATAAPI_KEY 注入，未配置时自动跳过不报错。
"""
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASE = "https://api.soccerdataapi.com"


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.lower()
    s = re.sub(r"\b(fc|cf|sc|ac|as|sv|afc|united|city|club|calcio|04|05|1899|1907)\b", " ", s)
    return "".join(ch for ch in s if ch.isalnum())


def api_get(path, token, timeout=20):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(
        f"{API_BASE}{path}{sep}auth_token={token}",
        headers={"Accept-Encoding": "gzip", "Content-Type": "application/json",
                 "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            import gzip
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def walk_matches(payload):
    out = []

    def rec(node):
        if isinstance(node, dict):
            if ("home_team" in node or "homeTeam" in node or "home" in node) and \
               ("away_team" in node or "awayTeam" in node or "away" in node):
                out.append(node)
            for v in node.values():
                rec(v)
        elif isinstance(node, list):
            for v in node:
                rec(v)

    rec(payload)
    return out


def jc_pairs():
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    cn2en = {}
    for cn, en in re.findall(r'"([\u4e00-\u9fa5][^"]*)":\s*"([A-Za-z][^"]*)"', html):
        cn2en.setdefault(cn, en)
    # 反向词典（TEAM_CN 等英→中映射）补齐 JC_EN 未覆盖的队名
    for en, cn in re.findall(r'"([A-Za-z][^"]*)":\s*"([\u4e00-\u9fa5][^"]*)"', html):
        cn2en.setdefault(cn, en)
    def resolve(cn):
        if cn in cn2en:
            return cn2en[cn]
        # 复合名兜底（与前端 findTeamId v48 同逻辑）：剥掉开头拉丁前缀，用中文余部反查
        m = re.match(r"^[A-Za-z][A-Za-z .]*?(?=[\u4e00-\u9fa5])", cn or "")
        if m:
            rest = cn[m.end():]
            if rest in cn2en:
                return cn2en[rest]
        return cn

    pairs = {}
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    for g in groups:
        h, a = g.get("home"), g.get("away")
        if h and a:
            pairs[(norm(resolve(h)), norm(resolve(a)))] = (h, a)
    return pairs


def main():
    token = (os.environ.get("SOCCERDATAAPI_KEY") or "").strip()
    if not token:
        print("[SKIP] SOCCERDATAAPI_KEY not set; skipping SoccerDataAPI cross-check.")
        return
    try:
        payload = api_get("/livescores/", token)
    except urllib.error.HTTPError as e:
        print(f"[WARN] livescores -> HTTP {e.code}", file=sys.stderr)
        return
    except Exception as e:
        print(f"[WARN] livescores -> {e}", file=sys.stderr)
        return
    remote = set()
    for it in walk_matches(payload):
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
           if any((h in rh or rh in h) and (a in ra or ra in a) for rh, ra in remote)}
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SoccerDataAPI",
        "checked": len(pairs), "matched": len(hit),
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
    }
    out_path = ROOT / "soccerdataapi_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: checked {len(pairs)}, matched {len(hit)}.")


if __name__ == "__main__":
    main()
