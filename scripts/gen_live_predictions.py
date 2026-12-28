#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""全量比赛自动预测积累器（原创实现，纯标准库）。

用途：给 predictions_live_log.json 持续积累「系统对全部比赛的赛前预测」——
  1) 生成：扫 ESPN 核心 slug 集未来 48 小时赛程（含过去 24 小时已完赛，供首跑回填），
     用与 gen_predictions.py 相同的模型口径（近10场、主客分拆、联赛基准归一化、
     Pi-Rating、休息天数、DC+双泊松+负二项融合、温度校准 s=0.66）生成预测并追加；
     取样严格排除本场本身（按 ESPN event id 过滤两队赛程），杜绝赛后信息泄漏。
  2) 评分：对开赛已过 2.5 小时仍未评分的条目，用 ESPN 记分板终场比分回填
     actualScore / actualResult / hit / brier 并置 scored。

幂等：同场（kickoffISO + 主客英文名）不重复写；已评分条目不重复评分。
进程内缓存：记分板按 (slug, 日期) 缓存、球队赛程按 (slug, teamId) 缓存，同队同次运行只取一次。
输出：stdout 打印一行 JSON 摘要。
"""

import json
import math
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone

CST = timezone(timedelta(hours=8))
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_predictions as G  # noqa: E402

LOG_PATH = os.path.join(REPO, "predictions_live_log.json")
GEN_BACK_H = 24      # 回填窗口：过去 24 小时已完赛也生成（随后立即评分）
GEN_FWD_H = 48       # 预测窗口：未来 48 小时
SCORE_AFTER_H = 2.5  # 开赛后 2.5 小时可评分
SB_SLEEP = 0.05

_sb_cache = {}
_fx_cache = {}


def scoreboard(slug, ds):
    key = (slug, ds)
    if key in _sb_cache:
        return _sb_cache[key]
    try:
        j = G.fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ds}", 12)
        evs = j.get("events") or []
    except Exception:
        evs = []
    _sb_cache[key] = evs
    time.sleep(SB_SLEEP)
    return evs


def team_fx(slug, team_id, slug_lg):
    key = (slug, team_id)
    if key not in _fx_cache:
        try:
            _fx_cache[key] = G.espn_team_fx(slug, team_id, slug_lg)
        except Exception:
            _fx_cache[key] = []
    return _fx_cache[key]


def core_slugs(html):
    src = html
    app_p = os.path.join(REPO, "js", "app_core.js")
    if os.path.exists(app_p):
        try:
            src += "\n" + open(app_p, encoding="utf-8").read()
        except Exception:
            pass
    m = re.search(r"ESPN_CORE = new Set\(\[(.*?)\]\)", src, re.S)
    if not m:
        return []
    return re.findall(r'"([\w.]+)"', m.group(1))


def tier_of(pH, pD, pA):
    ps = sorted([pH, pD, pA], reverse=True)
    gap = ps[0] - ps[1]
    if gap >= 0.16:
        return "高置信"
    if gap >= 0.08:
        return "中置信"
    return "胶着/谨慎"


def fair_rq(lh, la):
    """模型整数公平盘：使让胜与让负概率最接近五五开的整数让球；并列时取 |rq| 更小者。
    与站内 rqSectionFor 的 fairRqFromMat 同口径（同一融合矩阵、符号约定一致）。"""
    best_v, best_diff = 0, None
    for v in range(-4, 5):
        rr = G.predict(lh, la, v)["rq"]
        diff = abs(rr["hw"] - rr["aw"])
        if best_diff is None or diff < best_diff - 1e-12 or (abs(diff - best_diff) <= 1e-12 and abs(v) < abs(best_v)):
            best_diff, best_v = diff, v
    return best_v


def compute_lambdas_live(slug, hid, aid, ev_id, ko_ms, slug_lg, pi_idx, lg_en_name, lg_country):
    """与 gen_predictions.compute_lambdas 同口径，但取样排除本场 event。"""
    drop_id = 1000000000 + int(ev_id)
    hf = [f for f in team_fx(slug, hid, slug_lg) if f["fixture"]["id"] != drop_id]
    af = [f for f in team_fx(slug, aid, slug_lg) if f["fixture"]["id"] != drop_id]
    hf_done = [f for f in hf if f["fixture"]["status"]["short"] == "FT"]
    af_done = [f for f in af if f["fixture"]["status"]["short"] == "FT"]
    if len(hf_done) < G.MIN_FX or len(af_done) < G.MIN_FX:
        return None, f"近场样本不足（主 {len(hf_done)} / 客 {len(af_done)}）"
    hr, ar = G.team_rates(hf, hid), G.team_rates(af, aid)
    if not hr["all"] or not ar["all"]:
        return None, "样本为空"
    h_gf = hr["home"]["gf"] if hr["home"] and hr["home"]["n"] >= 2 else hr["all"]["gf"]
    h_ga = hr["home"]["ga"] if hr["home"] and hr["home"]["n"] >= 2 else hr["all"]["ga"]
    a_gf = ar["away"]["gf"] if ar["away"] and ar["away"]["n"] >= 2 else ar["all"]["gf"]
    a_ga = ar["away"]["ga"] if ar["away"] and ar["away"]["n"] >= 2 else ar["all"]["ga"]
    bh = G.lg_base(hr["lg"]["name"] if hr["lg"] else None, hr["lg"]["country"] if hr["lg"] else "")
    ba = G.lg_base(ar["lg"]["name"] if ar["lg"] else None, ar["lg"]["country"] if ar["lg"] else "")
    bm_key = G.lg_base_key(lg_en_name, lg_country)
    bm = G.LEAGUE_BASE[bm_key] if bm_key else ((bh[0] + ba[0]) / 2, (bh[1] + ba[1]) / 2)
    lh = (h_gf / bh[0]) * (a_ga / ba[1]) * bm[0]
    la = (a_gf / ba[1]) * (h_ga / bh[0]) * bm[1]
    fd = hr["all"]["ppg"] - ar["all"]["ppg"]
    lh *= 1 + 0.03 * fd
    la *= 1 - 0.03 * fd
    h_rest, a_rest = G.rest_days(hf, ko_ms), G.rest_days(af, ko_ms)
    if h_rest is not None and a_rest is not None and min(h_rest, a_rest) <= 4 and abs(h_rest - a_rest) >= 2:
        rf = max(-0.07, min(0.07, (h_rest - a_rest) * 0.015))
        lh *= 1 + rf
        la *= 1 - rf
    return (lh, la), None


def apply_pi(lh, la, h_en, a_en, pi_idx):
    def pi_of(en_name):
        if not pi_idx or not en_name:
            return None
        clean = G.deacc(en_name).lower().strip()
        stripped = G.STRIP_SUF_PI.sub("", G.STRIP_PRE.sub("", clean)).strip()
        norm = lambda x: re.sub(r"[^a-z0-9]", "", G.deacc(x).lower())
        for c in (clean, stripped):
            if c and norm(c) in pi_idx:
                return pi_idx[norm(c)]
        return G.club_fallback(pi_idx, [clean, stripped])
    ph, pa = pi_of(h_en), pi_of(a_en)
    if ph and pa:
        pfac = max(-0.14, min(0.14, (ph["h"] - pa["a"]) * 0.08))
        lh *= 1 + pfac
        la *= 1 - pfac
    return lh, la


def main():
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    team_en, slug_lg, slugs_cn, app_ver = G.extract_site_dicts(html)
    en2cn = {}
    for cn, en in team_en.items():
        en2cn.setdefault(en, cn)
    slug2cn = {v: k for k, v in slugs_cn.items()}
    slugs = core_slugs(html)
    pi_idx = G.build_pi_index()
    mp = G.load_model_params()
    cal_s = float(mp.get("calS") or G.CAL_S)
    wts = mp.get("weights") or {}
    w_dc = float(wts.get("dc", 0.45))
    w_bp = float(wts.get("bp", 0.30))
    w_nb = float(wts.get("nb", 0.25))
    team_bias = mp.get("teamBias") or {}
    now = datetime.now(CST)
    now_ms = int(now.timestamp() * 1000)

    if os.path.exists(LOG_PATH):
        log = json.load(open(LOG_PATH, encoding="utf-8"))
    else:
        log = {"source": "全量比赛自动预测积累：scripts/gen_live_predictions.py 每日 09:30/21:30 生成（ESPN 核心联赛未来48h赛程，模型口径同竞彩预测：近10场+主客分拆+DC/双泊松/负二项融合+温度校准 s=0.66，取样排除本场）；赛后自动评分 actualScore/hit/brier", "entries": []}
    entries = log.setdefault("entries", [])
    have = set()
    for e in entries:
        have.add(dedup_key(e))

    summary = {"generated": 0, "genSkipped": [], "scored": 0, "changed": False, "slugs": len(slugs)}

    # ---------- 1) 生成 ----------
    days = [now + timedelta(days=d) for d in (-1, 0, 1, 2)]
    for slug in slugs:
        lg_en, lg_country = slug_lg.get(slug, ("", ""))
        lg_cn = slug2cn.get(slug, lg_en or slug)
        for day in days:
            for ev in scoreboard(slug, day.strftime("%Y%m%d")):
                comp = (ev.get("competitions") or [{}])[0]
                cs = comp.get("competitors") or []
                if len(cs) < 2:
                    continue
                hc = next((c for c in cs if c.get("homeAway") == "home"), cs[0])
                ac = next((c for c in cs if c.get("homeAway") == "away"), cs[1])
                if not (hc.get("team") and ac.get("team")):
                    continue
                try:
                    hid = int(hc["team"]["id"]); aid = int(ac["team"]["id"])
                    ev_id = int(ev.get("id"))
                except (TypeError, ValueError):
                    continue
                ko = ev.get("date")
                if not ko:
                    continue
                try:
                    ko_dt = datetime.fromisoformat(ko.replace("Z", "+00:00")).astimezone(CST)
                except ValueError:
                    continue
                ko_ms = int(ko_dt.timestamp() * 1000)
                hrs = (ko_ms - now_ms) / 3600000
                if hrs <= 0 or hrs > GEN_FWD_H:  # 开赛后不再生成赛前预测
                    continue
                h_en = hc["team"].get("displayName") or ""
                a_en = ac["team"].get("displayName") or ""
                probe = {"kickoffISO": ko_dt.strftime("%Y-%m-%dT%H:%M:%S+08:00"), "homeEn": h_en, "awayEn": a_en}
                if dedup_key(probe) in have:
                    continue
                try:
                    out, err = compute_lambdas_live(slug, hid, aid, ev_id, ko_ms, slug_lg, pi_idx, lg_en, lg_country)
                    if out is None:
                        summary["genSkipped"].append({"match": f"{h_en} vs {a_en}", "reason": err})
                        continue
                    lh, la = out
                    lh, la = apply_pi(lh, la, h_en, a_en, pi_idx)
                    lh, la = G.apply_server_team_bias(lh, la, en2cn.get(h_en, h_en), en2cn.get(a_en, a_en), team_bias)
                    lh = min(4.2, max(0.15, lh)); la = min(4.2, max(0.15, la))
                except Exception as ex:
                    summary["genSkipped"].append({"match": f"{h_en} vs {a_en}", "reason": f"异常：{ex}"})
                    continue
                frq = fair_rq(lh, la)
                res = G.predict(lh, la, frq, cal_s=cal_s, w_dc=w_dc, w_bp=w_bp, w_nb=w_nb, post_cal=mp.get("postCal"))
                raw_probs = res["rawProbs"]
                probs = [res["hw"], res["dr"], res["aw"]]
                pick = ["H", "D", "A"][probs.index(max(probs))]
                frq_r = res["rq"]
                frq_probs = [frq_r["hw"], frq_r["dr"], frq_r["aw"]]
                entry = {
                    "kickoffISO": probe["kickoffISO"],
                    "date": ko_dt.strftime("%Y-%m-%d"),
                    "league": lg_cn, "leagueSlug": slug,
                    "home": en2cn.get(h_en, h_en), "away": en2cn.get(a_en, a_en),
                    "homeEn": h_en, "awayEn": a_en,
                    "espnHomeId": hid, "espnAwayId": aid, "espnEventId": ev_id,
                    "pH": G.r1(probs[0] * 100), "pD": G.r1(probs[1] * 100), "pA": G.r1(probs[2] * 100),
                    "pick": pick, "tier": tier_of(*probs),
                    "rawProbs": [G.r1(x * 100) for x in raw_probs],
                    "rq": frq, "rqModel": True,
                    "rqPH": G.r1(frq_probs[0] * 100), "rqPD": G.r1(frq_probs[1] * 100), "rqPA": G.r1(frq_probs[2] * 100),
                    "rqPick": ["H", "D", "A"][frq_probs.index(max(frq_probs))],
                    "ou25": G.r1(res["o25"] * 100), "btts": G.r1(res["btts"] * 100),
                    "topScores": [s for s, _ in res["top"][:3]],
                    "lamH": G.r2(lh), "lamA": G.r2(la),
                    "modelVer": app_ver,
                    "note": "系统自动预测（scripts/gen_live_predictions.py，ESPN 近10场，取样排除本场）；伤停调整 0；未含本机学习修正",
                    "ts": now_ms, "scored": False,
                }
                entries.append(entry)
                have.add(dedup_key(entry))
                summary["generated"] += 1
                summary["changed"] = True

    # ---------- 2) 评分 ----------
    for e in entries:
        if e.get("scored"):
            continue
        try:
            ko_dt = datetime.fromisoformat(e["kickoffISO"])
        except Exception:
            continue
        if (now - ko_dt).total_seconds() < SCORE_AFTER_H * 3600:
            continue
        got = find_final_score(e)
        if not got:
            continue
        hg, ag = got
        actual = "H" if hg > ag else "A" if hg < ag else "D"
        e["actualScore"] = f"{hg}:{ag}"
        e["actualResult"] = actual
        e["hit"] = (e.get("pick") == actual)
        if e.get("rq") is not None and e.get("rqPick"):
            d = hg + float(e["rq"]) - ag
            e["rqHit"] = (e["rqPick"] == ("H" if d > 0 else "A" if d < 0 else "D"))
        ps = [e["pH"] / 100, e["pD"] / 100, e["pA"] / 100]
        obs = [1.0 if actual == k else 0.0 for k in ("H", "D", "A")]
        e["brier"] = round(sum((p - o) ** 2 for p, o in zip(ps, obs)), 4)  # 三分类 Brier（分量平方和）
        e["scored"] = True
        e["scoredAt"] = now_ms
        summary["scored"] += 1
        summary["changed"] = True

    if summary["changed"]:
        entries.sort(key=lambda e: e["kickoffISO"])
        log["generatedAt"] = now.strftime("%Y-%m-%d %H:%M")
        log["modelVer"] = app_ver
        with open(LOG_PATH, "w", encoding="utf-8") as fh:
            json.dump(log, fh, ensure_ascii=False, indent=1)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


def dedup_key(e):
    return f"{e.get('kickoffISO')}|{G.norm_tn(e.get('homeEn'))}|{G.norm_tn(e.get('awayEn'))}"


def find_final_score(e):
    slug = e.get("leagueSlug")
    if not slug:
        return None
    try:
        ko_dt = datetime.fromisoformat(e["kickoffISO"])
    except Exception:
        return None
    for off in (0, -1, 1):
        ds = (ko_dt + timedelta(days=off)).strftime("%Y%m%d")
        for ev in scoreboard(slug, ds):
            if str(ev.get("id")) != str(e.get("espnEventId")):
                # id 不符时再按队名兜底
                comp = (ev.get("competitions") or [{}])[0]
                cs = comp.get("competitors") or []
                if len(cs) < 2:
                    continue
                names = {G.norm_tn((c.get("team") or {}).get("displayName")) for c in cs}
                if G.norm_tn(e.get("homeEn")) not in names or G.norm_tn(e.get("awayEn")) not in names:
                    continue
            st = ((ev.get("status") or {}).get("type") or {}).get("state")
            if st != "post":
                continue
            comp = (ev.get("competitions") or [{}])[0]
            cs = comp.get("competitors") or []
            hc = next((c for c in cs if c.get("homeAway") == "home"), None)
            ac = next((c for c in cs if c.get("homeAway") == "away"), None)
            if not hc or not ac or hc.get("score") is None or ac.get("score") is None:
                continue
            # 主客朝向校验（id 兜底匹配时可能颠倒）
            if str((hc.get("team") or {}).get("id")) == str(e.get("espnAwayId")):
                return int(float(ac["score"])), int(float(hc["score"]))
            return int(float(hc["score"])), int(float(ac["score"]))
    return None


if __name__ == "__main__":
    sys.exit(main())
