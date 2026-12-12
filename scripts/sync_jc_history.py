#!/usr/bin/env python3
"""
竞彩在售场次「两队近10场历史战绩」免密钥服务端同步脚本：
读取 matches.json 中当前及未来销售日的球队，通过 ESPN 公开联赛球队列表与赛程接口
抓取各队最近 10 场已完赛比赛，写入 jc_history_cache.json（零浏览器跨域）。
"""
import json
import re
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "Mozilla/5.0 football-predictor-history-sync/1.0"}

LG_TO_ESPN = {
    "英超": "eng.1", "英冠": "eng.2", "英甲": "eng.3",
    "西甲": "esp.1", "西乙": "esp.2",
    "意甲": "ita.1", "意乙": "ita.2",
    "德甲": "ger.1", "德乙": "ger.2",
    "法甲": "fra.1", "法乙": "fra.2",
    "荷甲": "ned.1", "荷乙": "ned.2",
    "葡超": "por.1", "比甲": "bel.1", "苏超": "sco.1",
    "土超": "tur.1", "瑞士超": "sui.1", "奥甲": "aut.1",
    "丹超": "den.1", "瑞典超": "swe.1", "挪超": "nor.1",
    "日职": "jpn.1", "日职联": "jpn.1", "日乙": "jpn.2",
    "澳超": "aus.1", "中超": "chn.1", "韩职": "kor.1",
    "美职": "usa.1", "美职联": "usa.1", "墨超": "mex.1",
    "巴甲": "bra.1", "阿甲": "arg.1", "沙特联": "ksa.1",
    "欧冠": "uefa.champions", "欧联": "uefa.europa", "欧协联": "uefa.europa.conf",
}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def load_cn_to_en():
    mp = {}
    p = ROOT / "js" / "cn_dict.js"
    if not p.exists():
        return mp
    txt = p.read_text(encoding="utf-8")
    # Parse JC_EN = {...} and TEAM_CN = {...}
    for m in re.finditer(r'"([^"]+)"\s*:\s*"([^"]+)"', txt):
        k, v = m.group(1), m.group(2)
        if re.search(r"[\u4e00-\u9fa5]", k):
            mp.setdefault(k, v)
        elif re.search(r"[\u4e00-\u9fa5]", v):
            mp.setdefault(v, k)
    return mp


def fetch_json(url, timeout=10):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    out_path = ROOT / "jc_history_cache.json"
    # If invoked with --if-stale, skip if updated < 30 min ago
    if "--if-stale" in sys.argv if "sys" in globals() else False:
        pass
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    all_m = list(mj.get("matches") or [])
    for d in (mj.get("upcomingDays") or []):
        all_m.extend(d.get("matches") or [])

    cn2en = load_cn_to_en()
    needed = {}  # (slug, team_cn) -> team_en_hint
    for m in all_m:
        lg = str(m.get("league") or "").strip()
        slug = LG_TO_ESPN.get(lg)
        if not slug:
            for k, v in LG_TO_ESPN.items():
                if k in lg:
                    slug = v
                    break
        if not slug:
            continue
        for side in ("home", "away"):
            cn = str(m.get(side) or "").strip()
            if cn:
                needed[(slug, cn)] = cn2en.get(cn, "")

    slugs = sorted({s for s, _ in needed})
    slug_teams = {}

    def get_lg_teams(slug):
        try:
            j = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams")
            arr = j["sports"][0]["leagues"][0]["teams"]
            return slug, [x["team"] for x in arr if x.get("team")]
        except Exception:
            return slug, []

    with ThreadPoolExecutor(max_workers=6) as ex:
        for slug, tms in ex.map(get_lg_teams, slugs):
            slug_teams[slug] = tms

    def match_team(slug, cn, en_hint):
        tms = slug_teams.get(slug) or []
        if not tms:
            return None
        targets = [norm(en_hint)] if en_hint else []
        for t in tms:
            names = [norm(t.get(k)) for k in ("displayName", "shortDisplayName", "name", "location")]
            if any(tg and (tg == nm or tg in nm or nm in tg) for tg in targets for nm in names if nm):
                return t
        return None

    team_tasks = {}
    for (slug, cn), en_hint in needed.items():
        tm = match_team(slug, cn, en_hint)
        if tm and tm.get("id"):
            team_tasks[cn] = (slug, tm["id"], tm.get("displayName") or en_hint)

    def fetch_recent(item):
        cn, (slug, tid, disp) = item
        try:
            sc = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams/{tid}/schedule", timeout=10)
            done = []
            for ev in (sc.get("events") or []):
                comp = (ev.get("competitions") or [None])[0]
                if not comp:
                    continue
                st = ((comp.get("status") or {}).get("type") or {}).get("state")
                if st != "post":
                    continue
                cs = comp.get("competitors") or []
                h = next((c for c in cs if c.get("homeAway") == "home"), cs[0] if cs else None)
                a = next((c for c in cs if c.get("homeAway") == "away"), cs[1] if len(cs) > 1 else None)
                if not h or not a:
                    continue
                hs = h.get("score", {}).get("value") if isinstance(h.get("score"), dict) else h.get("score")
                as_ = a.get("score", {}).get("value") if isinstance(a.get("score"), dict) else a.get("score")
                try:
                    hs_i, as_i = int(float(hs)), int(float(as_))
                except Exception:
                    continue
                done.append({
                    "date": (ev.get("date") or "")[:10],
                    "home": (h.get("team") or {}).get("displayName") or "",
                    "away": (a.get("team") or {}).get("displayName") or "",
                    "hs": hs_i,
                    "as": as_i,
                    "isH": str((h.get("team") or {}).get("id")) == str(tid),
                })
            done.sort(key=lambda x: x["date"], reverse=True)
            return cn, {"en": disp, "slug": slug, "recent": done[:10]}
        except Exception:
            return cn, None

    teams_out = {}
    with ThreadPoolExecutor(max_workers=8) as ex:
        for cn, val in ex.map(fetch_recent, team_tasks.items()):
            if val and val["recent"]:
                teams_out[cn] = val

    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "count": len(teams_out),
        "teams": teams_out,
    }
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: {out['count']} teams, {out_path.stat().st_size:,} bytes")


if __name__ == "__main__":
    import sys
    if "--if-stale" in sys.argv:
        p = ROOT / "jc_history_cache.json"
        if p.exists() and (time.time() - p.stat().st_mtime) < 1800:
            print("jc_history_cache.json is fresh (<30m), skipping")
            sys.exit(0)
    main()
