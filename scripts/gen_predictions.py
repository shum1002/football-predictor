#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""每日系统预测生成器（原创实现，纯标准库）。

用途：给 predictions_log.json 补齐「系统预测存档」——
  1) 对 matches.json 当前在售（顶层 matches + upcomingDays）中尚未进日志的场次，
     用 VM 口径复刻网站模型生成预测并追加；
  2) 对日志中未评分条目评分（比分来源：matches.json results[] → 竞彩历史赛果归档.csv）。

模型口径（与站内 index.html 对齐）：
  - 数据：ESPN 免 Key 通道（同 v58）——scoreboard 匹配本场 event 取两队 ESPN id
    （取不到再用联赛 teams 列表按名匹配），球队 schedule 近场（单赛事口径）；
  - teamRates：近 10 场、时近加权 W(i)=0.5^(i/10)、单场进失球 >4 截尾、主客分离（样本 n>=2 才用分拆值）；
  - λ：v52 分联赛基准归一化（LEAGUE_BASE/LGB 常量抄录自 index.html）+ 状态动量（ppg 差 ×3%）
       + Pi-Rating 修正（leagues_cache.json，±14% 封顶）+ 休息天数疲劳修正（±7% 封顶）；
       Club Elo 因仓库无 elo_cache.json 处于未激活状态，与站内一致地跳过；
  - 矩阵：Dixon-Coles(45%) + 双变量泊松(30%) + 负二项(25%) 融合（N=8, rho=-0.13, rDisp=12）；
  - v54 概率校准：融合矩阵整体温度缩放 s=0.66 后归一，全部派生量同源；
  - 无伤停数据：伤停调整恒为 0，条目 note 中注明；不含任何设备本机的学习修正（localStorage 不可知）。

幂等：已在日志中的场次（salesDate|code）不重复生成；已评分条目不重复评分。
输出：stdout 打印一行 JSON 摘要 {generated, scored, skipped, changed}。
"""

import csv
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone

CST = timezone(timedelta(hours=8))
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARCHIVE_CSV = os.path.expanduser("~/workspace/goals/github-500/files/竞彩历史赛果归档.csv")
CAL_S = 0.66
MIN_FX = 3  # 每队至少 3 场已完赛样本才生成（低于此跳过并报告，不编造）

# ---------- 常量抄录自 index.html（v52 标定，近3季） ----------
LEAGUE_BASE = {
    "ENG1": (1.608, 1.356), "ENG2": (1.458, 1.151), "ENG3": (1.438, 1.182), "ENG4": (1.47, 1.215),
    "ESP1": (1.51, 1.175), "ESP2": (1.429, 1.069), "ITA1": (1.383, 1.206), "ITA2": (1.402, 1.13),
    "GER1": (1.775, 1.447), "GER2": (1.668, 1.336), "FRA1": (1.556, 1.295), "FRA2": (1.383, 1.155),
    "NED1": (1.752, 1.427), "POR1": (1.473, 1.224), "TUR1": (1.576, 1.245), "NOR1": (1.761, 1.458),
    "SCO1": (1.596, 1.276), "SCO2": (1.385, 1.159), "BEL1": (1.569, 1.224), "GRE1": (1.481, 1.184),
    "AUT1": (1.435, 1.239), "UCL": (1.84, 1.42), "CHN1": (1.741, 1.331), "JPN1": (1.397, 1.182),
    "KOR1": (1.753, 1.364), "USA1": (1.728, 1.3), "BRA1": (1.472, 1.057), "ARG1": (1.18, 0.885),
    "MEX1": (1.616, 1.232), "RUS1": (1.48, 1.162), "AUS1": (1.657, 1.633), "GLOBAL": (1.518, 1.236),
}
LGB_CN = {"英超": "ENG1", "英冠": "ENG2", "英甲": "ENG3", "英乙": "ENG4", "西甲": "ESP1", "西乙": "ESP2",
          "意甲": "ITA1", "意乙": "ITA2", "德甲": "GER1", "德乙": "GER2", "法甲": "FRA1", "法乙": "FRA2",
          "荷甲": "NED1", "葡超": "POR1", "土超": "TUR1", "挪超": "NOR1", "苏超": "SCO1", "比甲": "BEL1",
          "奥甲": "AUT1", "希超": "GRE1", "欧冠": "UCL", "欧罗巴": "UCL", "中超": "CHN1", "日职联": "JPN1",
          "日职": "JPN1", "韩K联": "KOR1", "韩职": "KOR1", "美职联": "USA1", "美职": "USA1", "巴甲": "BRA1",
          "阿甲": "ARG1", "墨西超": "MEX1", "墨超": "MEX1", "俄超": "RUS1", "澳超": "AUS1", "瑞典超": "GLOBAL",
          "芬超": "GLOBAL", "丹超": "GLOBAL", "瑞士超": "GLOBAL", "捷克甲": "GLOBAL", "波兰甲": "GLOBAL", "欧协联": "GLOBAL"}
LGB_EN = {"premierleague": "ENG1", "championship": "ENG2", "leagueone": "ENG3", "leaguetwo": "ENG4",
          "laliga": "ESP1", "primeradivision": "ESP1", "segundadivision": "ESP2", "laliga2": "ESP2",
          "seriea": "ITA1", "serieb": "ITA2", "bundesliga": "GER1", "2bundesliga": "GER2", "ligue1": "FRA1",
          "ligue2": "FRA2", "eredivisie": "NED1", "primeiraliga": "POR1", "ligaportugal": "POR1",
          "superlig": "TUR1", "eliteserien": "NOR1", "premiership": "SCO1", "scottishpremiership": "SCO1",
          "scottishchampionship": "SCO2", "proleague": "BEL1", "jupilerproleague": "BEL1", "firstdivisiona": "BEL1",
          "championsleague": "UCL", "uefachampionsleague": "UCL", "europaleague": "UCL", "uefaeuropaleague": "UCL",
          "aleague": "AUS1", "aleaguemen": "AUS1", "mls": "USA1", "majorleaguesoccer": "USA1", "ligamx": "MEX1",
          "j1league": "JPN1", "kleague1": "KOR1", "kleague": "KOR1", "brasileirao": "BRA1", "campeonatobrasileiro": "BRA1"}
ESPN_JC_SLUG = {"欧罗巴": "uefa.europa", "欧联杯": "uefa.europa", "日职": "jpn.1"}
CLUB_FILL = {"de", "la", "di", "van", "der", "dos", "das", "do", "del", "degli", "delle", "club", "fc", "cf",
             "sc", "ac", "afc", "rc", "rcd", "osc", "losc", "kv", "sv", "fk", "sk", "as", "ss", "us", "cs",
             "cd", "sd", "sp", "acf", "ogc"}
STRIP_PRE = re.compile(r"^(fc|cf|sc|ac|as|sv|fk|sk|losc|rkc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+", re.I)
STRIP_SUF_PI = re.compile(r"\s+(fc|cf|sc|ac|as|sv|fk|sk|afc|cf|bc|cfc|calcio|04|05|1899|1907)$", re.I)


def deacc(s):
    return "".join(c for c in unicodedata.normalize("NFD", str(s or "")) if not (0x300 <= ord(c) <= 0x36F))


def norm_tn(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", deacc(s).lower())).strip()


def lg_norm(s):
    return re.sub(r"[^a-z0-9]", "", deacc(s).lower())


def r1(v):
    return math.floor(v * 10 + 0.5) / 10


def r2(v):
    return math.floor(v * 100 + 0.5) / 100


# ---------- 从 index.html + 拆分后的 js/* 提取字典 ----------
def extract_site_dicts(html):
    parts = [html]
    for rel in ("js/cn_dict.js", "js/app_core.js", "js/views_detail.js", "js/data_leagues.js"):
        p = os.path.join(REPO, rel)
        if os.path.exists(p):
            try:
                parts.append(open(p, encoding="utf-8").read())
            except Exception:
                pass
    src = "\n".join(parts)
    dec = json.JSONDecoder()
    jc_en = {}
    m = re.search(r"const JC_EN = ", src)
    if m:
        jc_en, _ = dec.raw_decode(src[m.end():])
    team_cn = {}
    m = re.search(r"const TEAM_CN = ", src)
    if m:
        obj, _ = dec.raw_decode(src[m.end():])
        team_cn.update(obj)
    for mm in re.finditer(r"Object\.assign\(TEAM_CN, ", src):
        try:
            obj, _ = dec.raw_decode(src[mm.end():])
            if isinstance(obj, dict):
                team_cn.update(obj)
        except Exception:
            pass
    team_en = {}
    for en, cn in team_cn.items():
        team_en[cn] = en
    team_en.update(jc_en)
    for en, cn in team_cn.items():
        if cn not in team_en:
            team_en[cn] = en
    slug_lg = {}
    m = re.search(r"const ESPN_SLUG_LG = \{(.*?)\n\};", src, re.S)
    if m:
        for sm in re.finditer(r'"([\w.]+)":\["([^"]*)","([^"]*)"\]', m.group(1)):
            slug_lg[sm.group(1)] = (sm.group(2), sm.group(3))
    slugs = {}
    for sm in re.finditer(r'\{\s*id:\s*\d+,\s*slug:\s*"([^"]+)",\s*cn:\s*"([^"]+)"\s*\}', src):
        slugs[sm.group(2)] = sm.group(1)
    ver = re.search(r'APP_VER = "([^"]+)"', src)
    return team_en, slug_lg, slugs, (ver.group(1) if ver else "gen")


def jc_en_name(team_en, cn):
    en = team_en.get(cn)
    if not en:
        zh = re.sub(r"^[A-Za-z0-9 .'\-/]+", "", cn or "")
        if zh and zh != cn:
            en = team_en.get(zh)
    return en or ""


def espn_slug_for(cn_league, slugs):
    raw = (cn_league or "").strip()
    if not raw:
        return None
    if raw in ESPN_JC_SLUG:
        return ESPN_JC_SLUG[raw]
    return slugs.get(raw)


def lg_base_key(name, country):
    raw = (name or "").strip()
    if not raw:
        return None
    if raw in LGB_CN:
        return LGB_CN[raw]
    n, c = lg_norm(raw), lg_norm(country)
    if c == "austria" and n == "bundesliga":
        return "AUT1"
    if c == "brazil" and n == "seriea":
        return "BRA1"
    if c == "china" and n == "superleague":
        return "CHN1"
    if c == "greece" and n.startswith("superleague"):
        return "GRE1"
    return LGB_EN.get(n)


def lg_base(name, country):
    k = lg_base_key(name, country)
    return LEAGUE_BASE[k] if k else LEAGUE_BASE["GLOBAL"]


# ---------- ESPN 免 Key 数据 ----------
UA = {"User-Agent": "Mozilla/5.0 (compatible; football-predictor-gen/1.0)"}


def fetch_json(url, timeout=12):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def name_match(disp, en):
    a, b = norm_tn(disp), norm_tn(en)
    if not a or not b:
        return False
    if a == b or a in b or b in a:
        return True
    # 兜底：去纯数字 token（1899/04 等年份后缀）后做 token 子集匹配
    ta = {t for t in a.split() if not t.isdigit()}
    tb = {t for t in b.split() if not t.isdigit()}
    return bool(ta) and bool(tb) and (ta <= tb or tb <= ta)


def kickoff_ms(m):
    mt = re.match(r"(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})", str(m.get("kickoff") or ""))
    if not mt:
        return 0
    now = datetime.now(CST)
    t = datetime(now.year, int(mt.group(1)), int(mt.group(2)), int(mt.group(3)), int(mt.group(4)), tzinfo=CST)
    if t.timestamp() < now.timestamp() - 6 * 3600:
        t = t.replace(year=now.year + 1)
    return int(t.timestamp() * 1000)


def espn_event_for(slug, en_h, en_a, ko_ms):
    base = datetime.fromtimestamp((ko_ms or int(time.time() * 1000)) / 1000, CST)
    for off in (0, -1, 1):
        ds = (base + timedelta(days=off)).strftime("%Y%m%d")
        try:
            j = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ds}", 9)
        except Exception:
            continue
        for ev in j.get("events") or []:
            comps = (ev.get("competitions") or [{}])[0].get("competitors") or []
            if len(comps) < 2:
                continue
            hc = next((c for c in comps if c.get("homeAway") == "home"), comps[0])
            ac = next((c for c in comps if c.get("homeAway") == "away"), comps[1])

            def id_of(c, en):
                t = c.get("team") or {}
                if name_match(t.get("displayName"), en):
                    try:
                        return int(t.get("id"))
                    except (TypeError, ValueError):
                        return None
                return None

            hn = (hc.get("team") or {}).get("displayName")
            an = (ac.get("team") or {}).get("displayName")
            if (name_match(hn, en_h) and name_match(an, en_a)) or (name_match(hn, en_a) and name_match(an, en_h)):
                hid = id_of(hc, en_h) or id_of(ac, en_h)
                aid = id_of(ac, en_a) or id_of(hc, en_a)
                if hid and aid:
                    return hid, aid
    return None


_team_list_cache = {}


def espn_team_id_by_name(slug, en_name):
    if slug not in _team_list_cache:
        lst = []
        try:
            j = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams", 10)
            raw = (((j.get("sports") or [{}])[0].get("leagues") or [{}])[0])
            for t in raw.get("teams") or []:
                team = t.get("team") or {}
                try:
                    lst.append((int(team.get("id")), team.get("displayName") or ""))
                except (TypeError, ValueError):
                    pass
        except Exception:
            lst = []
        _team_list_cache[slug] = lst
    lst = _team_list_cache[slug]
    for tid, name in lst:
        if norm_tn(name) == norm_tn(en_name):
            return tid
    for tid, name in lst:
        if name_match(name, en_name):
            return tid
    return None


def espn_team_fx(slug, team_id, slug_lg):
    lg = slug_lg.get(slug, ("", ""))
    out = []
    j = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams/{team_id}/schedule", 12)
    for ev in j.get("events") or []:
        comp = (ev.get("competitions") or [None])[0]
        if not comp:
            continue
        cs = comp.get("competitors") or []
        if len(cs) < 2:
            continue
        hc = next((c for c in cs if c.get("homeAway") == "home"), cs[0])
        ac = next((c for c in cs if c.get("homeAway") == "away"), cs[1])
        if not (hc.get("team") and ac.get("team")):
            continue
        st = (ev.get("status") or {}).get("type") or (comp.get("status") or {}).get("type") or {}
        done = st.get("state") == "post"

        def gv(x):
            s = x.get("score")
            if s is None:
                return None
            v = s.get("value") if isinstance(s, dict) else None
            if v is None:
                try:
                    v = float(s)
                except (TypeError, ValueError):
                    return None
            return v

        try:
            eid = int(ev.get("id") or 0)
            hid = int((hc["team"]).get("id"))
            aid = int((ac["team"]).get("id"))
        except (TypeError, ValueError):
            continue
        out.append({
            "fixture": {"id": 1000000000 + eid, "date": ev.get("date"), "status": {"short": "FT" if done else "NS"}},
            "league": {"name": lg[0], "country": lg[1]},
            "teams": {"home": {"id": hid, "name": hc["team"].get("displayName") or ""},
                      "away": {"id": aid, "name": ac["team"].get("displayName") or ""}},
            "goals": {"home": gv(hc) if done else None, "away": gv(ac) if done else None},
        })
    return out


# ---------- 模型复刻 ----------
def team_rates(fixtures, team_id):
    done = [f for f in fixtures if f["fixture"]["status"]["short"] == "FT"]
    done.sort(key=lambda f: f["fixture"]["date"] or "", reverse=True)
    done = done[:10]

    def agg(at_home):
        gf = ga = w = pts = 0.0
        n = 0
        for i, f in enumerate(done):
            is_h = f["teams"]["home"]["id"] == team_id
            if at_home is not None and is_h != at_home:
                continue
            s0 = (f["goals"]["home"] if is_h else f["goals"]["away"]) or 0
            c0 = (f["goals"]["away"] if is_h else f["goals"]["home"]) or 0
            s, c = min(s0, 4), min(c0, 4)
            wt = 0.5 ** (i / 10)
            gf += s * wt
            ga += c * wt
            w += wt
            pts += (3 if s0 > c0 else 1 if s0 == c0 else 0) * wt
            n += 1
        return {"gf": gf / w, "ga": ga / w, "ppg": pts / w, "n": n} if w else None

    counts = {}
    for f in done:
        nm = (f.get("league") or {}).get("name")
        if nm:
            k = nm + "|" + ((f.get("league") or {}).get("country") or "")
            counts[k] = counts.get(k, 0) + 1
    lg = None
    if counts:
        k = max(counts, key=lambda kk: counts[kk])
        p = k.split("|")
        lg = {"name": p[0], "country": p[1] if len(p) > 1 else ""}
    return {"all": agg(None), "home": agg(True), "away": agg(False), "lg": lg}


def build_pi_index():
    try:
        j = json.load(open(os.path.join(REPO, "leagues_cache.json")))
        ratings = j.get("piRatings") or {}
    except Exception:
        return None
    idx = {}
    for team, val in ratings.items():
        k = re.sub(r"[^a-z0-9]", "", deacc(team).lower())
        idx[k] = dict(val, team=team)
        ks = STRIP_SUF_PI.sub("", STRIP_PRE.sub("", deacc(team).lower().strip())).strip()
        ks = re.sub(r"[^a-z0-9]", "", ks)
        if ks and ks != k:
            idx[ks] = dict(val, team=team)
    return idx


def club_fallback(idx, cands):
    norm = lambda x: re.sub(r"[^a-z0-9]", "", deacc(x).lower())
    for c in cands:
        nc = norm(c)
        if not nc or len(nc) < 4:
            continue
        best = None
        for k in idx:
            if nc in k or k in nc:
                if best is None or len(k) > len(best):
                    best = k
        if best:
            return idx[best]
    for c in cands:
        ct = {t for t in re.split(r"[^a-z0-9]+", deacc(c).lower()) if t and t not in CLUB_FILL}
        if len(ct) < 2:
            continue
        best, best_key = None, None
        for k, v in idx.items():
            tt = {t for t in re.split(r"[^a-z0-9]+", deacc(v.get("team") or "").lower()) if t and t not in CLUB_FILL}
            if not tt:
                continue
            if ct <= tt or tt <= ct:
                key = (len(tt), -len(k))
                if best_key is None or key[0] < best_key[0] or (key[0] == best_key[0] and len(k) > -best_key[1]):
                    best, best_key = v, key
        if best:
            return best
    return None


def lookup_pi(idx, team_en, name):
    if not idx or not name:
        return None
    en = team_en.get(name) or name
    clean = deacc(en).lower().strip()
    stripped = STRIP_SUF_PI.sub("", STRIP_PRE.sub("", clean)).strip()
    norm = lambda x: re.sub(r"[^a-z0-9]", "", deacc(x).lower())
    for c in (clean, stripped):
        if c and norm(c) in idx:
            return idx[norm(c)]
    return club_fallback(idx, [clean, stripped])


def rest_days(full_list, ref_ms):
    cand = []
    for f in full_list:
        d = f["fixture"].get("date")
        if not d:
            continue
        try:
            t = datetime.fromisoformat(d.replace("Z", "+00:00")).timestamp() * 1000
        except ValueError:
            continue
        if t <= ref_ms:
            cand.append(t)
    if not cand:
        return None
    d = round((ref_ms - max(cand)) / 86400000)
    return d if 0 <= d <= 21 else None


def pois(k, l):
    return math.exp(-l) * (l ** k) / math.factorial(k)


def bivar_pois(i, j, l1, l2, l3):
    s = 0.0
    for k in range(min(i, j) + 1):
        s += (l1 ** (i - k) / math.factorial(i - k)) * (l2 ** (j - k) / math.factorial(j - k)) * (l3 ** k / math.factorial(k))
    return math.exp(-(l1 + l2 + l3)) * s


def nb_vec(n, l, r):
    out = [(r / (r + l)) ** r]
    q = l / (r + l)
    for k in range(1, n + 1):
        out.append(out[k - 1] * ((k - 1 + r) / k) * q)
    return out


def post_calibrate(probs, pc):
    """胜平负事后校准：按 t 压缩置信度，再修正平局/客胜偏置；未配置时原样返回。"""
    if not pc:
        return list(probs)
    q = [max(p, 1e-6) ** pc["t"] if p > 0 else 0.0 for p in probs]
    q = [q[0], q[1] * math.exp(pc["d"]), q[2] * math.exp(pc["a"])]
    s = sum(q)
    return [x / s for x in q]


def market_blend(probs, spf, w=0.8):
    """影子记录：赔率隐含概率占 w 与模型加权，仅用于对比评估，不改变页面显示。"""
    try:
        inv = [1.0 / float(x) for x in spf]
        if len(inv) != 3:
            return None
    except (TypeError, ValueError, ZeroDivisionError):
        return None
    s = sum(inv)
    return [r1((w * inv[i] / s + (1 - w) * probs[i]) * 100) for i in range(3)]


def load_model_params():
    p = os.path.join(REPO, "model_params.json")
    try:
        if os.path.exists(p):
            return json.load(open(p, encoding="utf-8"))
    except Exception:
        pass
    return {"calS": CAL_S, "weights": {"dc": 0.45, "bp": 0.30, "nb": 0.25}, "teamBias": {}}


def build_elo_index():
    p = os.path.join(REPO, "elo_cache.json")
    idx = {}
    try:
        if os.path.exists(p):
            j = json.load(open(p, encoding="utf-8"))
            ratings = j.get("ratings") or j.get("teams") or {}
            if isinstance(ratings, dict):
                for k, v in ratings.items():
                    elo = v.get("elo") if isinstance(v, dict) else v
                    if elo is not None:
                        idx[re.sub(r"[^a-z0-9]", "", deacc(k).lower())] = float(elo)
            elif isinstance(ratings, list):
                for item in ratings:
                    if isinstance(item, dict) and item.get("team") and item.get("elo") is not None:
                        idx[re.sub(r"[^a-z0-9]", "", deacc(item["team"]).lower())] = float(item["elo"])
    except Exception:
        pass
    return idx


def lookup_elo(elo_idx, team_en, name, en_hint=""):
    if not elo_idx or (not name and not en_hint):
        return None
    en = en_hint or team_en.get(name) or name
    for cand in (en, name):
        if not cand:
            continue
        k = re.sub(r"[^a-z0-9]", "", deacc(cand).lower())
        if k in elo_idx:
            return elo_idx[k]
    # 子串回退（如 Hertha Berlin -> Hertha, SV Darmstadt 98 -> Darmstadt）
    clean = re.sub(r"[^a-z0-9 ]", " ", deacc(en).lower())
    toks = [t for t in clean.split() if len(t) >= 4 and t not in CLUB_FILL]
    for t in toks:
        if t in elo_idx:
            return elo_idx[t]
        for k, v in elo_idx.items():
            if t == k or (len(t) >= 5 and k.startswith(t)):
                return v
    return None


def predict(lh, la, rq, cal_s=None, w_dc=0.45, w_bp=0.30, w_nb=0.25, post_cal=None):
    cs = float(cal_s) if cal_s else CAL_S
    n, rho, rdisp = 8, -0.13, 12
    l3 = min(0.18, 0.08 * min(lh, la))
    l1, l2 = max(0.05, lh - l3), max(0.05, la - l3)
    nbh, nba = nb_vec(n, lh, rdisp), nb_vec(n, la, rdisp)
    mat_raw = [[0.0] * (n + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        for j in range(n + 1):
            pdc = pois(i, lh) * pois(j, la)
            if i == 0 and j == 0:
                pdc *= max(0.0, 1 - lh * la * rho)
            elif i == 0 and j == 1:
                pdc *= max(0.0, 1 + lh * rho)
            elif i == 1 and j == 0:
                pdc *= max(0.0, 1 + la * rho)
            elif i == 1 and j == 1:
                pdc *= max(0.0, 1 - rho)
            mat_raw[i][j] = w_dc * pdc + w_bp * bivar_pois(i, j, l1, l2, l3) + w_nb * nbh[i] * nba[j]
    # 与网页 predict 同口径：分区校准一次，保留分区内各比分的相对权重。
    mass = [0.0, 0.0, 0.0]
    for i, row in enumerate(mat_raw):
        for j, cell in enumerate(row):
            row[j] = max(0.0, cell) ** cs
            mass[0 if i > j else 1 if i == j else 2] += row[j]
    total = sum(mass)
    if not math.isfinite(total) or total <= 0:
        raise ValueError("Invalid score matrix")
    raw_probs = [p / total for p in mass]
    target = post_calibrate(raw_probs, post_cal)
    scale = [q / p if p else 0.0 for p, q in zip(mass, target)]
    hw = dr = aw = o25 = btts = rhw = rdr = raw = 0.0
    scores = []
    has_rq = rq is not None
    rqv = float(rq) if has_rq else 0.0
    for i in range(n + 1):
        for j in range(n + 1):
            p = mat_raw[i][j] * scale[0 if i > j else 1 if i == j else 2]
            if i > j:
                hw += p
            elif i == j:
                dr += p
            else:
                aw += p
            if i + j > 2.5:
                o25 += p
            if i > 0 and j > 0:
                btts += p
            if has_rq:
                d = (i + rqv) - j
                if d > 0:
                    rhw += p
                elif d == 0:
                    rdr += p
                else:
                    raw += p
            scores.append((f"{i}:{j}", p))
    scores.sort(key=lambda x: -x[1])
    return {"hw": hw, "dr": dr, "aw": aw, "o25": o25, "btts": btts, "rawProbs": raw_probs,
            "top": scores[:5], "rq": ({"v": rqv, "hw": rhw, "dr": rdr, "aw": raw} if has_rq else None)}


def compute_lambdas(m, slug, hid, aid, slug_lg, team_en, pi_idx):
    hf = espn_team_fx(slug, hid, slug_lg)
    af = espn_team_fx(slug, aid, slug_lg)
    hf_done = [f for f in hf if f["fixture"]["status"]["short"] == "FT"]
    af_done = [f for f in af if f["fixture"]["status"]["short"] == "FT"]
    if len(hf_done) < MIN_FX or len(af_done) < MIN_FX:
        return None, f"近场样本不足（主 {len(hf_done)} / 客 {len(af_done)}，需各 ≥{MIN_FX}）"
    hr, ar = team_rates(hf, hid), team_rates(af, aid)
    if not hr["all"] or not ar["all"]:
        return None, "样本为空"
    h_gf = hr["home"]["gf"] if hr["home"] and hr["home"]["n"] >= 2 else hr["all"]["gf"]
    h_ga = hr["home"]["ga"] if hr["home"] and hr["home"]["n"] >= 2 else hr["all"]["ga"]
    a_gf = ar["away"]["gf"] if ar["away"] and ar["away"]["n"] >= 2 else ar["all"]["gf"]
    a_ga = ar["away"]["ga"] if ar["away"] and ar["away"]["n"] >= 2 else ar["all"]["ga"]
    bh = lg_base(hr["lg"]["name"] if hr["lg"] else None, hr["lg"]["country"] if hr["lg"] else "")
    ba = lg_base(ar["lg"]["name"] if ar["lg"] else None, ar["lg"]["country"] if ar["lg"] else "")
    bm_key = lg_base_key(m.get("league"), "")
    bm = LEAGUE_BASE[bm_key] if bm_key else ((bh[0] + ba[0]) / 2, (bh[1] + ba[1]) / 2)
    lh = (h_gf / bh[0]) * (a_ga / ba[1]) * bm[0]
    la = (a_gf / ba[1]) * (h_ga / bh[0]) * bm[1]
    fd = hr["all"]["ppg"] - ar["all"]["ppg"]
    lh *= 1 + 0.03 * fd
    la *= 1 - 0.03 * fd
    ko = kickoff_ms(m)
    h_rest, a_rest = rest_days(hf, ko), rest_days(af, ko)
    if h_rest is not None and a_rest is not None and min(h_rest, a_rest) <= 4 and abs(h_rest - a_rest) >= 2:
        rf = max(-0.07, min(0.07, (h_rest - a_rest) * 0.015))
        lh *= 1 + rf
        la *= 1 - rf
    ph, pa = lookup_pi(pi_idx, team_en, m["home"]), lookup_pi(pi_idx, team_en, m["away"])
    if ph and pa:
        pfac = max(-0.14, min(0.14, (ph["h"] - pa["a"]) * 0.08))
        lh *= 1 + pfac
        la *= 1 - pfac
    lh = min(4.2, max(0.15, lh))
    la = min(4.2, max(0.15, la))
    return (lh, la), None


# ---------- 评分（与站内 scoreSnapshotCalc 同口径） ----------
def pick_letter(probs):
    return ["H", "D", "A"][probs.index(max(probs))]


def score_calc(snap, score_str):
    try:
        hg, ag = (int(x) for x in str(score_str).split(":"))
    except Exception:
        return None
    if not isinstance(snap.get("probs"), list) or len(snap["probs"]) < 3:
        return None
    outcome = "H" if hg > ag else "A" if hg < ag else "D"
    hits = {"wdl": pick_letter(snap["probs"]) == outcome}
    rq = snap.get("rqPick")
    if rq and rq.get("v") is not None and rq.get("pick"):
        d = hg + float(rq["v"]) - ag
        hits["rq"] = rq["pick"] == ("H" if d > 0 else "A" if d < 0 else "D")
    if snap.get("ou25") is not None:
        hits["ou"] = (snap["ou25"] >= 50) == (hg + ag >= 3)
    if snap.get("btts") is not None:
        hits["btts"] = (snap["btts"] >= 50) == (hg > 0 and ag > 0)
    if snap.get("topScores"):
        hits["score"] = f"{hg}:{ag}" in snap["topScores"][:3]
        hits["scoreTop1"] = snap["topScores"][0] == f"{hg}:{ag}"
    return {"hg": hg, "ag": ag, "hits": hits}


CN_ALIAS = {"阿维河": "里奥阿维", "毕尔巴鄂": "毕尔巴鄂竞技", "葡萄牙体育": "里斯本竞技",
            "里斯本": "里斯本竞技", "国米": "国际米兰", "曼彻斯特城": "曼城",
            "托特纳姆热刺": "热刺", "托特纳姆": "热刺", "纽卡斯尔": "纽卡斯尔联",
            "纽卡": "纽卡斯尔联", "埃斯托里": "埃斯托里尔", "本菲卡B": "本菲卡B队",
            "波尔蒂芒": "波尔蒂芒人"}


def norm_pair_key(h, a):
    clean = lambda s: CN_ALIAS.get(re.sub(r"\s+", "", str(s or "")),
                                   re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "", deacc(s or "").lower()))
    return clean(h) + "|" + clean(a)


def apply_server_team_bias(lh, la, h_name, a_name, team_bias):
    if not team_bias:
        return lh, la
    th = team_bias.get(h_name) or {}
    ta = team_bias.get(a_name) or {}
    fh = max(0.88, min(1.12, float(th.get("attBias", 1.0)) * float(ta.get("defBias", 1.0))))
    fa = max(0.88, min(1.12, float(ta.get("attBias", 1.0)) * float(th.get("defBias", 1.0))))
    return min(4.2, max(0.15, lh * fh)), min(4.2, max(0.15, la * fa))


def fallback_lambdas_elo_pi(m, team_en, pi_idx, elo_idx):
    bm_key = lg_base_key(m.get("league"), "")
    bm = LEAGUE_BASE[bm_key] if bm_key else LEAGUE_BASE["GLOBAL"]
    lh, la = bm[0], bm[1]
    eh = lookup_elo(elo_idx, team_en, m.get("home"), m.get("_en_h", ""))
    ea = lookup_elo(elo_idx, team_en, m.get("away"), m.get("_en_a", ""))
    if eh is not None and ea is not None:
        elo_diff = (eh + 65.0) - ea
        ew = 1.0 / (1.0 + 10.0 ** (-elo_diff / 400.0))
        lh = bm[0] * (0.65 + 0.70 * ew)
        la = bm[1] * (0.65 + 0.70 * (1.0 - ew))
    ph = lookup_pi(pi_idx, team_en, m.get("_en_h") or m.get("home"))
    pa = lookup_pi(pi_idx, team_en, m.get("_en_a") or m.get("away"))
    if ph and pa:
        pfac = max(-0.14, min(0.14, (ph["h"] - pa["a"]) * 0.08))
        lh *= 1 + pfac
        la *= 1 - pfac
    return min(4.2, max(0.15, lh)), min(4.2, max(0.15, la))


def main():
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    team_en, slug_lg, slugs, app_ver = extract_site_dicts(html)
    en2cn = {en: cn for cn, en in team_en.items()}
    mj = json.load(open(os.path.join(REPO, "matches.json"), encoding="utf-8"))
    mp = load_model_params()
    cal_s = float(mp.get("calS") or CAL_S)
    wts = mp.get("weights") or {}
    w_dc = float(wts.get("dc", 0.45))
    w_bp = float(wts.get("bp", 0.30))
    w_nb = float(wts.get("nb", 0.25))
    team_bias = mp.get("teamBias") or {}

    log_path = os.path.join(REPO, "predictions_log.json")
    log = json.load(open(log_path, encoding="utf-8"))
    entries = log.setdefault("entries", [])
    have = {f"{e['salesDate']}|{e['code']}" for e in entries}
    pi_idx = build_pi_index()
    elo_idx = build_elo_index()
    summary = {"generated": [], "scored": [], "skipped": [], "changed": False}

    # 1) 评分：matches.json results[] + beidan + live_now.json + leisu_ds_cache.json + sportstats/tsdb + CSV
    score_map = {}
    pair_score_map = {}
    for r in mj.get("results") or []:
        if r.get("salesDate") and r.get("code") and r.get("score"):
            score_map[f"{r['salesDate']}|{r['code']}"] = r["score"]
        if r.get("home") and r.get("away") and r.get("score"):
            pair_score_map[norm_pair_key(r["home"], r["away"])] = r["score"]
    for b in mj.get("beidan") or []:
        if b.get("home") and b.get("away") and b.get("score"):
            pair_score_map[norm_pair_key(b["home"], b["away"])] = b["score"]
    for cache_fn in ("live_now.json", "leisu_ds_cache.json", "sportstats_cache.json", "tsdb_cache.json"):
        cp = os.path.join(REPO, cache_fn)
        if os.path.exists(cp):
            try:
                cj = json.load(open(cp, encoding="utf-8"))
                for cm in cj.get("matches") or []:
                    if cm.get("status") == "finished" and cm.get("hs") is not None and cm.get("as") is not None:
                        sc_s = f"{int(cm['hs'])}:{int(cm['as'])}"
                        h_raw, a_raw = cm.get("home", ""), cm.get("away", "")
                        for hh in (h_raw, en2cn.get(h_raw, "")):
                            for aa in (a_raw, en2cn.get(a_raw, "")):
                                if hh and aa:
                                    pair_score_map.setdefault(norm_pair_key(hh, aa), sc_s)
            except Exception:
                pass
    if os.path.exists(ARCHIVE_CSV):
        try:
            with open(ARCHIVE_CSV, encoding="utf-8-sig", newline="") as fh:
                for row in csv.DictReader(fh):
                    k = f"{row.get('销售日')}|{row.get('场次')}"
                    if row.get("全场比分") and k not in score_map:
                        score_map[k] = row["全场比分"]
        except Exception:
            pass
    for e in entries:
        if e.get("scored"):
            continue
        sc_str = score_map.get(f"{e['salesDate']}|{e['code']}") or pair_score_map.get(norm_pair_key(e.get("home"), e.get("away")))
        if not sc_str:
            continue
        sc = score_calc(e, sc_str)
        if not sc:
            continue
        e["actualScore"] = f"{sc['hg']}:{sc['ag']}"
        e["hits"] = sc["hits"]
        e["scored"] = True
        e["scoredAt"] = int(time.time() * 1000)
        summary["scored"].append({"salesDate": e["salesDate"], "code": e["code"], "score": e["actualScore"]})
        summary["changed"] = True

    # 2) 构建 live_now + leisu_ds_cache 辅助索引以补全北单联赛/开赛时间
    aux_by_pair = {}
    for cache_fn in ("live_now.json", "leisu_ds_cache.json"):
        cp = os.path.join(REPO, cache_fn)
        if os.path.exists(cp):
            try:
                for cm in json.load(open(cp, encoding="utf-8")).get("matches") or []:
                    h_raw, a_raw = cm.get("home", ""), cm.get("away", "")
                    for hh in (h_raw, en2cn.get(h_raw, "")):
                        for aa in (a_raw, en2cn.get(a_raw, "")):
                            if hh and aa:
                                aux_by_pair.setdefault(norm_pair_key(hh, aa), cm)
            except Exception:
                pass

    # 3) 生成：当天及未来两天全部竞足 + 北单场次
    today_cst = datetime.now(CST).strftime("%Y-%m-%d")
    allowed_dates = {(datetime.now(CST) + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(3)}
    todo = [(mj["salesDate"], m, "jingcai") for m in mj.get("matches") or [] if mj.get("salesDate") in allowed_dates]
    for day in mj.get("upcomingDays") or []:
        if day.get("salesDate") in allowed_dates:
            todo += [(day["salesDate"], m, "jingcai") for m in day.get("matches") or []]
    # 合并北单（matches.json beidan）
    jc_pairs = {norm_pair_key(m.get("home"), m.get("away")): m for _, m, _ in todo}
    # v207 去重：同对阵已有未评分条目（近7天）不再重复生成北单预测
    bd_seen_pairs = {norm_pair_key(e.get("home"), e.get("away")) for e in entries
                     if not e.get("scored") and not e.get("void")
                     and str(e.get("code") or "").startswith("BD")}
    for b in mj.get("beidan") or []:
        if not b or not b.get("home") or not b.get("away") or not b.get("code") or b.get("score"):
            continue
        if norm_pair_key(b["home"], b["away"]) in bd_seen_pairs:
            continue
        pk = norm_pair_key(b["home"], b["away"])
        aux = aux_by_pair.get(pk) or {}
        jc_ref = jc_pairs.get(pk) or {}
        sd = today_cst
        ko_str = b.get("kickoff") or jc_ref.get("kickoff") or ""
        if not ko_str and aux.get("time"):
            try:
                dt = datetime.fromisoformat(str(aux["time"]).replace("Z", "+00:00")).astimezone(CST)
                sd = dt.strftime("%Y-%m-%d")
                ko_str = dt.strftime("%m-%d %H:%M")
            except Exception:
                pass
        if sd not in allowed_dates:
            continue
        b_copy = dict(b)
        b_copy["code"] = f"BD{b['code']}"
        b_copy["league"] = b.get("league") or jc_ref.get("league") or aux.get("league") or "北单"
        if not ko_str:
            continue  # v207：无真实开赛时间不填假时间、不生成（等同步通道补 kickoff）
        b_copy["kickoff"] = ko_str
        if b_copy.get("rq") is None and jc_ref.get("rq") is not None:
            b_copy["rq"] = jc_ref["rq"]
        if aux.get("slug"):
            b_copy["_slug"] = aux["slug"]
        if aux.get("home"):
            b_copy["_en_h"] = aux["home"]
        if aux.get("away"):
            b_copy["_en_a"] = aux["away"]
        todo.append((sd, b_copy, "beidan"))

    for sales_date, m, m_type in todo:
        key = f"{sales_date}|{m['code']}"
        if key in have:
            continue
        en_h = m.get("_en_h") or jc_en_name(team_en, m["home"])
        en_a = m.get("_en_a") or jc_en_name(team_en, m["away"])
        slug = m.get("_slug") or espn_slug_for(m.get("league"), slugs)
        lam, src_note = None, "ESPN 免Key 近10场"
        if en_h and en_a and slug:
            try:
                ev = espn_event_for(slug, en_h, en_a, kickoff_ms(m))
                hid = ev[0] if ev else espn_team_id_by_name(slug, en_h)
                aid = ev[1] if ev else espn_team_id_by_name(slug, en_a)
                if hid and aid:
                    lam, _ = compute_lambdas(m, slug, hid, aid, slug_lg, team_en, pi_idx)
            except Exception:
                lam = None
        if lam is None:
            lam = fallback_lambdas_elo_pi(m, team_en, pi_idx, elo_idx)
            src_note = "Club Elo + Pi-Rating + 联赛基准"
        lh, la = apply_server_team_bias(lam[0], lam[1], m["home"], m["away"], team_bias)
        rq = m.get("rq")
        res = predict(lh, la, rq, cal_s=cal_s, w_dc=w_dc, w_bp=w_bp, w_nb=w_nb, post_cal=mp.get("postCal"))
        probs = [res["hw"], res["dr"], res["aw"]]
        rq_pick = None
        if res["rq"]:
            rp = [res["rq"]["hw"], res["rq"]["dr"], res["rq"]["aw"]]
            v = res["rq"]["v"]
            rq_pick = {"v": int(v) if float(v).is_integer() else v,
                       "pick": pick_letter(rp), "probs": [r1(x * 100) for x in rp]}
        entry = {
            "salesDate": sales_date, "code": m["code"], "type": m_type, "league": m.get("league"),
            "home": m["home"], "away": m["away"], "kickoff": m.get("kickoff"),
            "hr": m.get("hr"), "ar": m.get("ar"), "hrLg": m.get("hrLg"), "arLg": m.get("arLg"),
            "probs": [r1(x * 100) for x in probs],
            "rawProbs": [r1(x * 100) for x in res["rawProbs"]],
            "rqPick": rq_pick,
            "blendProbs": market_blend(probs, m.get("spf")),
            "topScores": [s for s, _ in res["top"][:3]],
            "ou25": r1(res["o25"] * 100), "btts": r1(res["btts"] * 100),
            "lamH": r2(lh), "lamA": r2(la), "modelVer": app_ver,
            "note": f"系统预测（{m_type} · {src_note} · calS={cal_s}）；已接入服务器累积偏置学习",
            "ts": int(time.time() * 1000), "scored": False,
        }
        entries.append(entry)
        have.add(key)
        summary["generated"].append({"salesDate": sales_date, "code": m["code"], "type": m_type,
                                     "match": f"{m['home']} vs {m['away']}", "probs": entry["probs"],
                                     "lamH": entry["lamH"], "lamA": entry["lamA"]})
        summary["changed"] = True

    if summary["changed"]:
        entries.sort(key=lambda e: (e["salesDate"], e["code"]))
        log["generatedAt"] = datetime.now(CST).strftime("%Y-%m-%d %H:%M")
        log["modelVer"] = app_ver
        with open(log_path, "w", encoding="utf-8") as fh:
            json.dump(log, fh, ensure_ascii=False, indent=1)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
