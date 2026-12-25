#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""往期复盘历史清账（v207，大风 2026-12-25 选方案 C）。

对 predictions_log.json 未评分条目按真实赛果补评，来源（每条注明 scoreSource）：
  1) matches.json results[] / beidan[].score
  2) 足彩网北京单场页过期行比分（expire=0，含竞彩同场）
  3) 竞彩历史赛果归档 CSV（销售日+场次）
  4) ESPN scoreboard（联赛 slug + all，按英文队名与日期窗匹配，已完赛才用）
补评不到且销售日已超 48 小时的条目标记 void（作废移出复盘，保留原始预测概率）；
同对阵重复生成的北单条目只保留最早一条，其余标记 void/duplicate。
禁止编造比分；--dry-run 只报告不写文件。
"""
import csv
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_predictions as g  # noqa: E402

CST = timezone(timedelta(hours=8))
REPO = g.REPO
ZG_BEIDAN = "https://cp.zgzcw.com/lottery/bdplayvsforJsp.action?lotteryId=200"

# 中文队名别名 → 规范名（北单简称 vs 竞彩全名同场不同名，系统性核对后补充）
CN_ALIAS = {
    "阿维河": "里奥阿维", "毕尔巴鄂": "毕尔巴鄂竞技",
    "葡萄牙体育": "里斯本竞技", "里斯本": "里斯本竞技",
    "国米": "国际米兰", "曼彻斯特城": "曼城", "托特纳姆热刺": "热刺",
    "托特纳姆": "热刺", "纽卡斯尔": "纽卡斯尔联", "纽卡": "纽卡斯尔联",
    "埃斯托里": "埃斯托里尔", "本菲卡B": "本菲卡B队", "波尔蒂芒": "波尔蒂芒人",
    "鲁席尼亚": "卢西塔尼亚", "OFI克里": "OFI克里特", "特里波利": "特里波利斯",
    "卡拉玛达": "卡拉马塔", "奥林匹亚": "奥林匹亚科斯",
}


def canon(name):
    n = re.sub(r"\s+", "", str(name or ""))
    return CN_ALIAS.get(n, n)


def pair_key(h, a):
    return canon(h) + "|" + canon(a)


def fetch_text(url, encoding="utf-8"):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; football-predictor/1.0)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode(encoding, "ignore")


def zg_beidan_results():
    """足彩网北单过期行 → {(salesDate, code): (home, away, score)} 与 pair 索引。"""
    out = {}
    try:
        html = fetch_text(ZG_BEIDAN)
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 足彩网北单抓取失败: {e}", file=sys.stderr)
        return out
    parts = re.split(r"<strong>(\d{4}-\d{2}-\d{2})星期", html)
    for i in range(1, len(parts), 2):
        sales, body = parts[i], parts[i + 1]
        for chunk in re.split(r'(?=<tr show="1")', body)[1:]:
            tag = chunk[:chunk.find(">")]
            if 'expire="0"' not in tag:
                continue
            mid = re.search(r'id="tr_(\d+)"', tag)
            teams = re.findall(r'\btn="([^"]+)"', chunk)
            # 比分出现在对阵文本「主队 X:Y 客队」；tn 属性顺序为主/客
            txt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", chunk))
            if len(teams) < 2:
                continue
            m = re.search(re.escape(teams[0]) + r"\s+(\d+):(\d+)\s+" + re.escape(teams[1]), txt)
            if not m:
                m = re.search(r"\b(\d+):(\d+)\b", txt)
            if mid and m:
                out[(sales, "BD" + mid.group(1))] = (teams[0], teams[1], f"{m.group(1)}:{m.group(2)}")
    return out


def espn_events(slug, ds):
    try:
        j = g.fetch_json(
            f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={ds}", 12)
    except Exception:
        return []
    evs = []
    for ev in j.get("events") or []:
        st = ((ev.get("status") or {}).get("type") or {}).get("name") or ""
        if st != "STATUS_FULL_TIME":
            continue
        comps = (ev.get("competitions") or [{}])[0].get("competitors") or []
        if len(comps) < 2:
            continue
        hc = next((c for c in comps if c.get("homeAway") == "home"), comps[0])
        ac = next((c for c in comps if c.get("homeAway") == "away"), comps[1])
        try:
            hg, ag = int(hc.get("score")), int(ac.get("score"))
        except (TypeError, ValueError):
            continue
        evs.append({
            "home": (hc.get("team") or {}).get("displayName") or "",
            "away": (ac.get("team") or {}).get("displayName") or "",
            "score": f"{hg}:{ag}", "date": str(ev.get("date") or "")[:10],
        })
    return evs


def main():
    dry = "--dry-run" in sys.argv
    now = datetime.now(CST)
    log_path = os.path.join(REPO, "predictions_log.json")
    log = json.load(open(log_path, encoding="utf-8"))
    entries = log.get("entries") or []
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    team_en, _slug_lg, slugs, _ver = g.extract_site_dicts(html)
    for cn, en in [("里奥阿维", "Rio Ave"), ("毕尔巴鄂竞技", "Athletic Club"),
                   ("里斯本竞技", "Sporting CP"), ("国际米兰", "Inter Milan")]:
        team_en.setdefault(cn, en)

    # ---- 赛果索引 ----
    by_code, by_pair = {}, {}   # value: (score, source)
    mj = json.load(open(os.path.join(REPO, "matches.json"), encoding="utf-8"))
    for r in mj.get("results") or []:
        if r.get("score"):
            by_code[(r.get("salesDate"), r.get("code"))] = (r["score"], "matches.json results")
            by_pair[pair_key(r.get("home"), r.get("away"))] = (r["score"], "matches.json results")
    for b in mj.get("beidan") or []:
        if b.get("score"):
            by_pair[pair_key(b.get("home"), b.get("away"))] = (b["score"], "matches.json beidan")
    zg = zg_beidan_results()
    for (sales, code), (h, a, sc) in zg.items():
        by_code.setdefault((sales, code), (sc, "足彩网北单开奖"))
        by_pair.setdefault(pair_key(h, a), (sc, "足彩网北单开奖"))
    if os.path.exists(g.ARCHIVE_CSV):
        try:
            with open(g.ARCHIVE_CSV, encoding="utf-8-sig", newline="") as fh:
                for row in csv.DictReader(fh):
                    if row.get("全场比分"):
                        by_code.setdefault((row.get("销售日"), row.get("场次")),
                                           (row["全场比分"], "竞彩历史赛果归档CSV"))
        except Exception:
            pass

    unscored = [e for e in entries if not e.get("scored") and not e.get("void")]
    # ESPN：按 (slug, 日期) 拉 scoreboard，联赛 slug + all 兜底
    espn_cache = {}

    def espn_lookup(e):
        en_h = g.jc_en_name(team_en, canon(e.get("home"))) or g.jc_en_name(team_en, e.get("home"))
        en_a = g.jc_en_name(team_en, canon(e.get("away"))) or g.jc_en_name(team_en, e.get("away"))
        if not en_h or not en_a:
            return None
        try:
            sd = datetime.strptime(e["salesDate"], "%Y-%m-%d")
        except Exception:
            return None
        slug_list = []
        s = g.espn_slug_for(e.get("league"), slugs)
        if s:
            slug_list.append(s)
        slug_list.append("all")
        for slug in slug_list:
            for off in range(-1, 4):
                ds = (sd + timedelta(days=off)).strftime("%Y%m%d")
                key = (slug, ds)
                if key not in espn_cache:
                    espn_cache[key] = espn_events(slug, ds)
                for ev in espn_cache[key]:
                    if g.name_match(ev["home"], en_h) and g.name_match(ev["away"], en_a):
                        return ev["score"], f"ESPN {slug} {ev['date']}"
        return None

    stats = {"before_unscored": len(unscored), "scored": 0, "void_dup": 0,
             "void_no_result": 0, "still_waiting": 0, "by_source": {}}
    # 重复北单：同对阵多条未评分只保留最早一条
    seen_pair = {}
    for e in sorted(unscored, key=lambda x: (x.get("salesDate") or "", x.get("code") or "")):
        if str(e.get("code") or "").startswith("BD"):
            pk = pair_key(e.get("home"), e.get("away"))
            if pk in seen_pair:
                e["void"] = True
                e["voidReason"] = "duplicate"
                e["voidNote"] = f"同对阵重复生成（保留 {seen_pair[pk]}），历史清账作废"
                stats["void_dup"] += 1
                continue
            seen_pair[pk] = f"{e.get('salesDate')}|{e.get('code')}"

    for e in unscored:
        if e.get("void"):
            continue
        hit = by_code.get((e.get("salesDate"), e.get("code"))) or by_pair.get(pair_key(e.get("home"), e.get("away")))
        # pair 命中须防同对阵不同日期串场：仅销售日距今 <=7 天或竞彩条目才用 pair
        if hit and (e.get("salesDate"), e.get("code")) not in by_code:
            try:
                age = (now.date() - datetime.strptime(e["salesDate"], "%Y-%m-%d").date()).days
            except Exception:
                age = 999
            if age > 7:
                hit = None
        if not hit:
            hit = espn_lookup(e)
        if hit:
            sc = g.score_calc(e, hit[0])
            if sc:
                e["actualScore"] = f"{sc['hg']}:{sc['ag']}"
                e["hits"] = sc["hits"]
                e["scored"] = True
                e["scoredAt"] = int(time.time() * 1000)
                e["scoreSource"] = hit[1]
                stats["scored"] += 1
                stats["by_source"][hit[1].split(" ")[0]] = stats["by_source"].get(hit[1].split(" ")[0], 0) + 1
                continue
        # 超 48 小时仍无真实赛果 → 作废移出复盘（保留概率）
        try:
            sd_end = datetime.strptime(e["salesDate"] + " 23:59", "%Y-%m-%d %H:%M").replace(tzinfo=CST)
            overdue = now > sd_end + timedelta(hours=48)
        except Exception:
            overdue = False
        if overdue:
            e["void"] = True
            e["voidReason"] = "no_result"
            e["voidNote"] = "超48小时无真实赛果回填（历史清账作废，保留原始预测）"
            stats["void_no_result"] += 1
        else:
            stats["still_waiting"] += 1

    stats["after_unscored"] = sum(1 for e in entries if not e.get("scored") and not e.get("void"))
    stats["total"] = len(entries)
    stats["scored_total"] = sum(1 for e in entries if e.get("scored"))
    stats["void_total"] = sum(1 for e in entries if e.get("void"))
    print(json.dumps(stats, ensure_ascii=False))
    if not dry:
        log["updatedAt"] = now.strftime("%Y-%m-%d %H:%M")
        with open(log_path, "w", encoding="utf-8") as fh:
            json.dump(log, fh, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
