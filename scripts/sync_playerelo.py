#!/usr/bin/env python3
"""
从 PlayerElo（data-api.playerelo.football）同步竞彩球队的核心球员 Elo，
输出 playerelo_cache.json：{updatedAt, teams: {<英文队名>: {avg, top: [{name, pos, elo}]}}}。
前端预测卡仅作展示对照（核心球员 Elo），不参与本站 λ 与概率计算。
契约（2026-12-09 实测）：Base https://data-api.playerelo.football，
Authorization: Bearer <key>；Free 档 500 次/月、突发 10 次/分。
端点：GET /v1/clubs?search=<名> 解析球队 -> GET /v1/clubs/{team_id}/players?limit=100 取全队名单（按 Elo 降序）。
调用护栏：单次运行 ≤120 次；调用间隔 ≥6.3 秒（压 10 次/分突发上限）。
凭证通过环境变量 PLAYERELO_API_KEY 注入，未配置时自动跳过不报错。
"""
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASE = "https://data-api.playerelo.football"
MAX_CALLS = 120
MIN_INTERVAL = 6.3
POS_CN = {"Goalkeeper": "门将", "Defender": "后卫", "Midfielder": "中场", "Attacker": "前锋"}
# 2026-12-09 实测：该站队名用土耳其变音拼写、且个别队名与本站词典不同，纯 ASCII 子串搜不到，需别名
SEARCH_ALIASES = {"Besiktas": ["Beşiktaş"], "Fenerbahce": ["Fenerbahçe"], "Viktoria Plzen": ["Plzen"]}

_calls = 0
_last_call = 0.0


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.lower()
    s = re.sub(r"\b(fc|cf|sc|ac|as|sv|afc|united|city|club|calcio|04|05|1899|1907)\b", " ", s)
    return "".join(ch for ch in s if ch.isalnum())


def api_get(path, key, timeout=30):
    global _calls, _last_call
    if _calls >= MAX_CALLS:
        raise RuntimeError("call budget exhausted")
    wait = MIN_INTERVAL - (time.time() - _last_call)
    if _last_call and wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        headers={"Authorization": f"Bearer {key}", "User-Agent": "football-predictor-sync/1.0"},
    )
    _calls += 1
    _last_call = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def jc_en_names():
    """竞彩球队中文名 -> 英文名（与 sync_soccerdataapi 同法：扫 index.html 词典 + 复合名兜底）。"""
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    # 词典已迁到 js/*.js（index.html 内无队名映射），须一并扫描，否则中文名解析不出英文名
    cn2en = {"维塞乌": "Academico Viseu", "维塞乌学院": "Academico Viseu"}
    for path in [ROOT / "index.html", *sorted((ROOT / "js").glob("*.js"))]:
        if not path.exists():
            continue
        html = path.read_text(encoding="utf-8", errors="ignore")
        for cn, en in re.findall(r'"([\u4e00-\u9fa5][^"]*)":\s*"([A-Za-z][^"]*)"', html):
            cn2en.setdefault(cn, en)
        for en, cn in re.findall(r'"([A-Za-z][^"]*)":\s*"([\u4e00-\u9fa5][^"]*)"', html):
            cn2en.setdefault(cn, en)

    def resolve(cn):
        if cn in cn2en:
            return cn2en[cn]
        m = re.match(r"^[A-Za-z][A-Za-z .]*?(?=[\u4e00-\u9fa5])", cn or "")
        if m:
            rest = cn[m.end():]
            if rest in cn2en:
                return cn2en[rest]
        return cn

    names = {}
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    for g in groups:
        for cn in (g.get("home"), g.get("away")):
            if cn:
                names[resolve(cn)] = cn
    return names  # {英文名: 中文名}


def search_variants(en):
    out = [en] + SEARCH_ALIASES.get(en, [])
    deacc = unicodedata.normalize("NFD", en)
    deacc = "".join(c for c in deacc if unicodedata.category(c) != "Mn")
    if deacc != en:
        out.append(deacc)
    words = [w for w in re.split(r"[^A-Za-zÀ-ÿ]+", deacc) if len(w) >= 4]
    if words and words[0] != en:
        out.append(words[0])
    return out


def resolve_club(en, key):
    target = norm(en)
    best = None
    for q in search_variants(en):
        try:
            rows = api_get(f"/v1/clubs?search={urllib.parse.quote(q)}&limit=10", key)
        except Exception as e:
            print(f"[WARN] clubs search '{q}' -> {e}", file=sys.stderr)
            continue
        if not isinstance(rows, list):
            continue
        for r in rows:
            rn = norm(r.get("name"))
            if rn == target:
                return r
            if best is None and len(rn) >= 4 and len(target) >= 4 and (rn in target or target in rn):
                best = r
        if best is not None:
            break
    return best


def main():
    key = (os.environ.get("PLAYERELO_API_KEY") or "").strip()
    if not key:
        print("[SKIP] PLAYERELO_API_KEY not set; skipping PlayerElo sync.")
        return
    en_names = jc_en_names()
    print(f"[INFO] {len(en_names)} unique JC teams to resolve.")
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "PlayerElo",
        "teams": {},
    }
    for en, cn in sorted(en_names.items()):
        if _calls >= MAX_CALLS:
            print("[WARN] call budget reached; stopping.", file=sys.stderr)
            break
        try:
            club = resolve_club(en, key)
            if not club:
                print(f"[MISS] {cn} ({en}): club not resolved")
                continue
            players = api_get(f"/v1/clubs/{club['team_id']}/players?limit=100", key)
            if not isinstance(players, list) or not players:
                print(f"[MISS] {cn} ({en}): no players")
                continue
            players = sorted(players, key=lambda p: p.get("elo") or 0, reverse=True)
            avg = sum((p.get("elo") or 0) for p in players) / len(players)
            top = [{"name": p.get("player_name") or "", "pos": POS_CN.get(p.get("position"), p.get("position") or ""),
                    "elo": round(p.get("elo") or 0)} for p in players[:5]]
            out["teams"][en] = {"avg": round(avg, 1), "top": top}
            print(f"[OK] {cn} ({en}) -> {club.get('name')}: {len(players)} players, avg {avg:.1f}, top {top[0]['name']} {top[0]['elo']}")
        except urllib.error.HTTPError as e:
            print(f"[WARN] {cn} ({en}) -> HTTP {e.code}", file=sys.stderr)
            if e.code in (401, 403, 429):
                break
        except Exception as e:
            print(f"[WARN] {cn} ({en}) -> {e}", file=sys.stderr)
    print(f"[INFO] API calls used: {_calls}")
    if not out["teams"]:
        print("[WARN] PlayerElo returned nothing usable; cache not written.")
        return
    out_path = ROOT / "playerelo_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path} with {len(out['teams'])} teams.")


if __name__ == "__main__":
    main()
