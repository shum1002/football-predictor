#!/usr/bin/env python3
"""
用 TheSportsDB V1（共享测试 key 123，无需注册、无直播数据）补 crests.json 的队徽缺口。

背景：crests.json 由 sync_crests.py（Wikidata + football-data.org）生成，但个别球队
（如 PSV Eindhoven、Bodø/Glimt）在归一化键下查不到，前端 crestUrl() 返回空、队徽不显示。
本脚本只做「元数据补缺」：以当前 matches.json 在售/赛果场次的球队为探查集，
逐队查 TheSportsDB 的 strBadge（队徽图），校验后按前端 normTN 同规则写入缺失键。
不覆盖已有键；无新增时不改文件。TheSportsDB 免费层限流 30 次/分钟，请求间隔 2.1s。
"""
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TSDB = "https://www.thesportsdb.com/api/v1/json/123"
UA = {"User-Agent": "football-predictor-crest-tsdb/1.0"}


def norm(s: str) -> str:
    """与前端 normTN / sync_crests.norm 一致：去重音、小写、非字母数字转空格。"""
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.lower()
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def variants(name: str):
    n = norm(name)
    out = {n}
    v = re.sub(r"^(afc|cf|fc|sc|ac|as|us|ss|rc|cd|ud|sd|ca|club)\s+", "", n)
    v = re.sub(r"\s+(fc|cf|sc|afc|bk|kv|sk|if|ff)$", "", v)
    out.add(v)
    out.add(re.sub(r"^(afc|cf|fc|sc)\s+", "", n))
    out.add(re.sub(r"\s+(fc|cf|sc|afc)$", "", n))
    return {x for x in out if len(x) >= 3}


def http_json(url: str, timeout: int = 25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def url_ok(url: str) -> bool:
    try:
        req = urllib.request.Request(url, headers=UA, method="GET")
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status == 200
    except Exception:
        return False


def tsdb_badge(query: str):
    """查 TheSportsDB 队徽；返回 (badge_url, matched_name) 或 (None, None)。"""
    cands = {
        query,
        query.replace("/", " "),
        norm(query),
        unicodedata.normalize("NFKD", query).encode("ascii", "ignore").decode(),
        unicodedata.normalize("NFKD", query).encode("ascii", "ignore").decode().replace("/", " "),
    }
    for q in cands:
        if not q:
            continue
        time.sleep(2.1)  # 免费层 30 次/分钟：每次调用前都限速，避免突发被限流返回 null
        try:
            data = http_json(TSDB + "/searchteams.php?t=" + urllib.parse.quote(q))
        except Exception as e:
            print(f"[WARN] tsdb search {q} -> {e}", file=sys.stderr)
            continue
        teams = data.get("teams") or []

        def fold(s):
            # 匹配校验专用折叠：ø/æ/ß 等在 norm 里会变空格，比较前先折成拉丁字母
            return norm(s.replace("ø", "o").replace("Ø", "O").replace("æ", "ae")
                        .replace("ß", "ss").replace("ł", "l").replace("đ", "d"))

        qt = set(fold(query).split())
        for t in teams:
            name = t.get("strTeam") or ""
            badge = t.get("strBadge") or ""
            if not badge:
                continue
            nt = set(fold(name).split())
            # 名称校验：词元有实质交集，避免错配到别的队
            if qt & nt and (qt <= nt or nt <= qt or len(qt & nt) >= min(len(qt), len(nt))):
                return badge, name
    return None, None


def site_team_names():
    """从 index.html 的 TEAM_CN / JC 映射与 matches.json 收集英文队名 -> 中文名。"""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    en2cn = {}
    m = re.search(r"const TEAM_CN = \{(.*?)\};", html, re.S)
    if m:
        for en, cn in re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1)):
            en2cn[en] = cn
    cn2en = {v: k for k, v in en2cn.items()}
    # 竞彩专用映射 JC_EN（中文 -> 英文）若存在也并入
    for m2 in re.finditer(r'"([^"]+)":\s*"([A-Za-z][^"]*)"', html):
        cn, en = m2.group(1), m2.group(2)
        if re.search(r"[\u4e00-\u9fa5]", cn) and en not in en2cn:
            cn2en.setdefault(cn, en)
    teams = {}  # en -> cn
    try:
        mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
        groups = list(mj.get("matches") or []) + list(mj.get("results") or [])
        for day in mj.get("upcomingDays") or []:
            groups += list(day.get("matches") or [])
        for g in groups:
            for cn in (g.get("home"), g.get("away")):
                if cn and cn in cn2en:
                    teams[cn2en[cn]] = cn
    except Exception as e:
        print(f"[WARN] matches.json parse -> {e}", file=sys.stderr)
    return teams


def main():
    crests_path = ROOT / "crests.json"
    crests = json.loads(crests_path.read_text(encoding="utf-8"))
    cmap = crests.get("map") or {}
    before = len(cmap)
    teams = site_team_names()
    # 已知缺口（站内 TEAM_EN 全称与探查集短名不一致时按全称补）：norm 键缺失才会被处理
    for en, cn in {"PSV Eindhoven": "PSV埃因霍温", "Bodø/Glimt": "博德闪耀"}.items():
        teams[en] = cn
    print(f"probe set: {len(teams)} teams from matches.json")
    added = []
    for en, cn in sorted(teams.items()):
        keys = variants(en)
        # 主英文键（前端 crestUrl 走 normTN 精确键）缺失即算缺口，中文键在也不能跳过
        if norm(en) in cmap:
            continue
        badge, matched = tsdb_badge(en)
        if not badge:
            print(f"[MISS] {en} ({cn}) -> no badge on TheSportsDB")
            time.sleep(2.1)
            continue
        if not url_ok(badge):
            print(f"[MISS] {en} -> badge url not 200: {badge}")
            time.sleep(2.1)
            continue
        for k in keys:
            cmap.setdefault(k, badge)
        if cn:
            cmap.setdefault(cn, badge)
        added.append(f"{en} ({cn}) -> {badge}")
        print(f"[ADD] {en} ({cn}) matched={matched}")
        time.sleep(2.1)
    if added:
        crests["map"] = cmap
        crests_path.write_text(json.dumps(crests, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote crests.json: {before} -> {len(cmap)} keys (+{len(added)} teams)")
    else:
        print("No gaps filled; crests.json unchanged.")


if __name__ == "__main__":
    main()
