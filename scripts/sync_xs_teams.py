#!/usr/bin/env python3
"""
跨源补充数据同步（无密钥）——修复杯赛跨联赛对阵落「样本估算」的问题。

根因（2026-12-09 实测确诊，F15）：predictJC 的 ESPN 通道按本场联赛 slug 拉
两队赛程；洲际杯（fifa.intercontinental_cup）这类杯赛 slug 下两队赛程为空
（帕尔梅拉斯/托卢卡在该 slug 下 schedule 均为 0 场），computePrediction 因
无已完赛样本返回 null，无 Key 设备随即落估算卡。两队真实近 10 场在其主
联赛（巴甲 bra.1 / 墨超 mex.1）slug 下齐全（ESPN 队 ID 全局通用）。

本脚本做的事：
1. 逐场复现前端 ESPN 通道的强度判定：记分板找事件 → 本场 slug 下两队赛程
   已完赛场次，两队均 ≥3 场即视为强通道，跳过。
2. 弱通道场次：按队 ID 在各主联赛 /teams 中定位该队主场联赛 slug，拉其
   赛程并转成 API-Football 形 fixtures，写入 xs_teams_cache.json。
3. 前端 predictJC / detailComputePrediction 在 ESPN 档与估算档之间新增
   「跨源数据预测」档，命中缓存时用 computePrediction 同口径实算。

ESPN 为既有已接入的无密钥源，无配额约束；脚本仍做 slug 级 /teams 缓存，
单次运行通常 <60 次请求。无任何凭证。
"""
import json
import re
import sys
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0", "Accept": "application/json"}
MIN_FINISHED = 3  # 与前端实算可用下限一致：少于 3 场已完赛样本视为弱通道

CALLS = 0


def get(path, timeout=20):
    global CALLS
    CALLS += 1
    req = urllib.request.Request(f"{ESPN}{path}", headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def deacc(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def norm_tn(s):
    s = deacc(s).lower()
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def name_match(disp, en):
    a, b = norm_tn(disp), norm_tn(en)
    return bool(a and b and (a == b or a in b or b in a))


# ---------- 从 index.html 解析前端同款字典，保证口径一致 ----------
def parse_frontend_maps():
    html = (ROOT / "index.html").read_text(encoding="utf-8")

    jc_slug = {}
    m = re.search(r"const ESPN_JC_SLUG = \{(.*?)\};", html, re.S)
    if m:
        for cn, slug in re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1)):
            jc_slug[cn] = slug

    slugs = []  # [{id, slug, cn}]
    m = re.search(r"const ESPN_SLUGS = \[(.*?)\n\];", html, re.S)
    if m:
        for sid, slug, cn in re.findall(
                r'\{\s*id:\s*(\d+),\s*slug:\s*"([^"]+)",\s*cn:\s*"([^"]*)"\s*\}', m.group(1)):
            slugs.append({"id": int(sid), "slug": slug, "cn": cn})

    slug_lg = {}
    m = re.search(r"const ESPN_SLUG_LG = \{(.*?)\n\};", html, re.S)
    if m:
        for slug, name, country in re.findall(
                r'"([^"]+)":\s*\["([^"]*)",\s*"([^"]*)"\]', m.group(1)):
            slug_lg[slug] = [name, country]

    core = set()
    m = re.search(r"const ESPN_CORE = new Set\(\[(.*?)\]\)", html, re.S)
    if m:
        core = set(re.findall(r'"([^"]+)"', m.group(1)))

    cn2en = {}
    for cn, en in re.findall(r'"([\u4e00-\u9fa5][^"]*)":\s*"([A-Za-z][^"]*)"', html):
        cn2en.setdefault(cn, en)
    for en, cn in re.findall(r'"([A-Za-z][^"]*)":\s*"([\u4e00-\u9fa5][^"]*)"', html):
        cn2en.setdefault(cn, en)

    def resolve(cn):
        if cn in cn2en:
            return cn2en[cn]
        mm = re.match(r"^[A-Za-z][A-Za-z .]*?(?=[\u4e00-\u9fa5])", cn or "")
        if mm:
            rest = cn[mm.end():]
            if rest in cn2en:
                return cn2en[rest]
        return cn

    return jc_slug, slugs, slug_lg, core, resolve


def jc_slug_for(league, jc_slug, slugs):
    raw = str(league or "").strip()
    if not raw:
        return None
    if raw in jc_slug:
        return jc_slug[raw]
    for lg in slugs:
        if lg["cn"] == raw:
            return lg["slug"]
    return None


def kickoff_dates_cst(m, year):
    """竞彩 kickoff（北京时间 'MM-DD HH:MM'）对应的 ESPN dates 参数候选（±1 天）。"""
    ko = str(m.get("kickoff") or "")
    mm = re.match(r"(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})", ko)
    if not mm:
        return []
    base = datetime(year, int(mm.group(1)), int(mm.group(2)),
                    int(mm.group(3)), int(mm.group(4)))
    return [(base + timedelta(days=off)).strftime("%Y%m%d") for off in (0, -1, 1)]


def find_event(slug, dates, en_h, en_a):
    for ds in dates:
        try:
            j = get(f"/{slug}/scoreboard?dates={ds}")
        except Exception:  # noqa: BLE001
            continue
        for ev in j.get("events") or []:
            comp = (ev.get("competitions") or [{}])[0]
            cs = comp.get("competitors") or []
            if len(cs) < 2:
                continue
            hc = next((c for c in cs if c.get("homeAway") == "home"), cs[0])
            ac = next((c for c in cs if c.get("homeAway") == "away"), cs[1])
            hn = (hc.get("team") or {}).get("displayName", "")
            an = (ac.get("team") or {}).get("displayName", "")
            if (name_match(hn, en_h) and name_match(an, en_a)) or \
               (name_match(hn, en_a) and name_match(an, en_h)):
                def id_of(c, en):
                    return int(c["team"]["id"]) if name_match(
                        (c.get("team") or {}).get("displayName", ""), en) else None
                hid = id_of(hc, en_h) or id_of(ac, en_h)
                aid = id_of(ac, en_a) or id_of(hc, en_a)
                if hid and aid:
                    return hid, aid
    return None


def fetch_schedule(slug, team_id):
    try:
        return get(f"/{slug}/teams/{team_id}/schedule")
    except Exception:  # noqa: BLE001
        return {}


def schedule_finished_count(payload):
    n = 0
    for ev in payload.get("events") or []:
        comp = (ev.get("competitions") or [{}])[0]
        st = (ev.get("status") or {}).get("type") or (comp.get("status") or {}).get("type") or {}
        if st.get("state") == "post":
            n += 1
    return n


def convert_schedule(payload, slug, slug_lg):
    """ESPN 球队赛程 → API-Football 形 fixtures（与前端 espnTeamFx 同口径）。"""
    lg = slug_lg.get(slug, ["", ""])
    out = []
    for ev in payload.get("events") or []:
        comp = (ev.get("competitions") or [{}])[0]
        cs = comp.get("competitors") or []
        if len(cs) < 2:
            continue
        hc = next((c for c in cs if c.get("homeAway") == "home"), cs[0])
        ac = next((c for c in cs if c.get("homeAway") == "away"), cs[1])
        if not hc.get("team") or not ac.get("team"):
            continue
        st = (ev.get("status") or {}).get("type") or (comp.get("status") or {}).get("type") or {}
        done = st.get("state") == "post"

        def gv(c):
            s = c.get("score")
            if s is None:
                return None
            v = s.get("value") if isinstance(s, dict) else None
            if v is None:
                try:
                    v = float(s)
                except (TypeError, ValueError):
                    return None
            return None if v is None else int(v)

        out.append({
            "fixture": {"id": 1000000000 + (int(ev["id"]) if str(ev.get("id", "")).isdigit() else 0),
                        "date": ev.get("date"),
                        "status": {"short": "FT" if done else "NS"}},
            "league": {"name": lg[0], "country": lg[1]},
            "teams": {"home": {"id": int(hc["team"]["id"]), "name": hc["team"].get("displayName", "")},
                      "away": {"id": int(ac["team"]["id"]), "name": ac["team"].get("displayName", "")}},
            "goals": {"home": gv(hc) if done else None, "away": gv(ac) if done else None},
            "score": {"halftime": None,
                      "fulltime": {"home": gv(hc) if done else None,
                                   "away": gv(ac) if done else None}},
        })
    out.sort(key=lambda f: f["fixture"]["date"] or "", reverse=True)
    return out


_teams_cache = {}


def teams_of_slug(slug):
    if slug not in _teams_cache:
        try:
            j = get(f"/{slug}/teams")
            lst = []
            for lg in ((j.get("sports") or [{}])[0].get("leagues") or []):
                for t in lg.get("teams") or []:
                    team = t.get("team") or {}
                    if team.get("id") and team.get("displayName"):
                        lst.append({"id": int(team["id"]), "name": team["displayName"]})
            _teams_cache[slug] = lst
        except Exception:  # noqa: BLE001
            _teams_cache[slug] = []
    return _teams_cache[slug]


def find_home_slug(team_id, candidate_slugs):
    for slug in candidate_slugs:
        if any(t["id"] == team_id for t in teams_of_slug(slug)):
            return slug
    return None


def find_team_id_by_name(candidate_slugs, en_name):
    for slug in candidate_slugs:
        for t in teams_of_slug(slug):
            if name_match(t["name"], en_name):
                return t["id"], slug
    return None, None


def main():
    jc_slug, slugs, slug_lg, _core, resolve = parse_frontend_maps()
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    year = int(str(mj.get("salesDate") or "2026")[:4])
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])

    # 主联赛候选：ESPN_SLUGS 中有真实 AF 联赛 ID 的条目优先，其次全部
    candidates = [lg["slug"] for lg in slugs if lg["id"] > 0]
    candidates += [lg["slug"] for lg in slugs if lg["slug"] not in candidates]

    teams_out = {}
    weak_matches, strong, unresolved = [], 0, []

    for m in groups:
        cnh, cna = m.get("home"), m.get("away")
        if not cnh or not cna:
            continue
        en_h, en_a = resolve(cnh), resolve(cna)
        slug = jc_slug_for(m.get("league"), jc_slug, slugs)
        ids = None
        if slug:
            ids = find_event(slug, kickoff_dates_cst(m, year), en_h, en_a)
        if ids and slug:
            hid, aid = ids
            n_h = schedule_finished_count(fetch_schedule(slug, hid))
            n_a = schedule_finished_count(fetch_schedule(slug, aid))
            if n_h >= MIN_FINISHED and n_a >= MIN_FINISHED:
                strong += 1
                continue
        # 弱通道：为两队补主联赛样本
        weak_matches.append(m.get("code"))
        for cn, en, tid in ((cnh, en_h, ids[0] if ids else None),
                            (cna, en_a, ids[1] if ids else None)):
            if en in teams_out:
                continue
            home_slug = None
            if tid:
                home_slug = find_home_slug(tid, candidates)
            if not home_slug:
                tid, home_slug = find_team_id_by_name(candidates, en)
            if not tid or not home_slug:
                unresolved.append(cn)
                continue
            fixtures = convert_schedule(fetch_schedule(home_slug, tid), home_slug, slug_lg)
            finished = [f for f in fixtures if f["fixture"]["status"]["short"] == "FT"]
            if len(finished) >= MIN_FINISHED:
                teams_out[en] = {"cn": cn, "id": tid, "fixtures": fixtures}
            else:
                unresolved.append(cn)

    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "ESPN home-league schedules (keyless)",
        "weakMatches": weak_matches,
        "teams": teams_out,
    }
    p = ROOT / "xs_teams_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    detail = {en: len([f for f in t["fixtures"] if f["fixture"]["status"]["short"] == "FT"])
              for en, t in teams_out.items()}
    print(f"Wrote {p}: weak={weak_matches} strong={strong} teams={detail} "
          f"unresolved={unresolved} (espn calls: {CALLS})")


if __name__ == "__main__":
    main()
