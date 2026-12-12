#!/usr/bin/env python3
"""
服务端实时比赛聚合脚本（零浏览器 CORS、5 分钟定时同步）：
聚合 ESPN 核心联赛公开记分板、SportScore 官方开发者 feed、OpenLigaDB（德甲/德乙）
以及可选的 BSD_TOKEN（若 GitHub Secrets 已配置），输出精简版 live_now.json。
包含：实时比分、半场比分、进行分钟、红黄牌、角球、联赛归属与简要事件。
"""
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "Mozilla/5.0 football-predictor-live-sync/1.0"}

ESPN_CORE_SLUGS = [
    ("eng.1", "英超"), ("eng.2", "英冠"), ("eng.3", "英甲"), ("eng.4", "英乙"),
    ("eng.w.1", "英女足超"), ("eng.w.fa", "英女足总杯"),
    ("esp.1", "西甲"), ("esp.2", "西乙"), ("esp.w.1", "西女足甲"),
    ("ita.1", "意甲"), ("ita.2", "意乙"),
    ("ger.1", "德甲"), ("ger.2", "德乙"),
    ("fra.1", "法甲"), ("fra.2", "法乙"), ("fra.w.1", "法女足甲"),
    ("ned.1", "荷甲"), ("ned.2", "荷乙"), ("ned.w.knvb_cup", "荷兰女足杯"),
    ("por.1", "葡超"), ("bel.1", "比甲"), ("tur.1", "土超"), ("sco.1", "苏超"), ("sco.2", "苏冠"),
    ("gre.1", "希腊超"), ("den.1", "丹超"), ("sui.1", "瑞士超"), ("aut.1", "奥甲"),
    ("rus.1", "俄超"), ("uefa.champions", "欧冠"),
    ("uefa.europa", "欧联"), ("uefa.europa.conf", "欧协联"),
    ("chn.1", "中超"), ("jpn.1", "日职联"), ("jpn.2", "日职乙"), ("kor.1", "韩K联"),
    ("aus.1", "澳超"), ("aus.w.1", "澳女足"), ("ind.1", "印超"),
    ("ksa.1", "沙特联"), ("usa.1", "美职联"), ("usa.ncaa.m.1", "美国大学联赛"),
    ("mex.1", "墨超"), ("mex.w.1", "墨女足甲"),
    ("bra.1", "巴甲"), ("arg.1", "阿甲"), ("bol.1", "玻利维亚甲级"), ("ecu.1", "厄瓜多尔甲级"),
    ("par.1.supercopa", "巴拉圭超级杯"), ("club.friendly", "俱乐部友谊赛"),
]


def fetch_json(url, headers=None, timeout=10):
    hdrs = {**UA, **(headers or {})}
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def pull_espn_slug(slug, lg_cn, date_str):
    out = []
    try:
        url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={date_str}"
        j = fetch_json(url, timeout=8)
        for ev in (j.get("events") or []):
            comp = (ev.get("competitions") or [None])[0]
            if not comp:
                continue
            cs = comp.get("competitors") or []
            h = next((c for c in cs if c.get("homeAway") == "home"), cs[0] if cs else None)
            a = next((c for c in cs if c.get("homeAway") == "away"), cs[1] if len(cs) > 1 else None)
            if not h or not a:
                continue
            st_obj = (comp.get("status") or {}).get("type") or {}
            state = st_obj.get("state") or "pre"
            status = "live" if state == "in" else ("finished" if state == "post" else "sched")
            clock = (comp.get("status") or {}).get("displayClock") or ""
            # Extract stats if available on scoreboard
            def stat_val(c, name):
                for s in (c.get("statistics") or []):
                    if s.get("name") == name or s.get("abbreviation") == name:
                        return s.get("displayValue")
                return None
            yc_h, yc_a = stat_val(h, "yellowCards"), stat_val(a, "yellowCards")
            rc_h, rc_a = stat_val(h, "redCards"), stat_val(a, "redCards")
            cor_h, cor_a = stat_val(h, "wonCorners"), stat_val(a, "wonCorners")
            out.append({
                "id": f"espn:{ev.get('id')}",
                "src": "ESPN",
                "league": lg_cn,
                "slug": slug,
                "home": (h.get("team") or {}).get("displayName") or "",
                "away": (a.get("team") or {}).get("displayName") or "",
                "hs": int(h["score"]) if str(h.get("score", "")).isdigit() else None,
                "as": int(a["score"]) if str(a.get("score", "")).isdigit() else None,
                "status": status,
                "min": clock if status == "live" else (st_obj.get("shortDetail") or ""),
                "time": ev.get("date") or "",
                "corners": [int(cor_h), int(cor_a)] if str(cor_h).isdigit() and str(cor_a).isdigit() else None,
                "yc": [int(yc_h), int(yc_a)] if str(yc_h).isdigit() and str(yc_a).isdigit() else None,
                "rc": [int(rc_h), int(rc_a)] if str(rc_h).isdigit() and str(rc_a).isdigit() else None,
            })
    except Exception:
        pass
    return out


def pull_sportscore():
    out = []
    try:
        j = fetch_json("https://sportscore.com/api/widget/matches/?sport=football&limit=50&src=football-predictor", timeout=10)
        for m in (j.get("matches") or []):
            st = (m.get("status") or "").lower()
            status = "live" if st == "live" else ("finished" if st in ("finished", "ended") else "sched")
            out.append({
                "id": f"ss:{m.get('id')}",
                "src": "SportScore",
                "league": m.get("competition") or "",
                "home": m.get("home") or "",
                "away": m.get("away") or "",
                "hs": m.get("home_score"),
                "as": m.get("away_score"),
                "status": status,
                "min": str(m.get("live_minute") or m.get("status_text") or ""),
                "time": m.get("time") or "",
                "homeLogo": m.get("home_logo") or "",
                "awayLogo": m.get("away_logo") or "",
            })
    except Exception:
        pass
    return out


def pull_bsd():
    token = os.environ.get("BSD_TOKEN", "").strip()
    if not token:
        return []
    out = []
    now_utc = datetime.now(timezone.utc)
    cst = now_utc + timedelta(hours=8)
    d_yest = (cst - timedelta(days=1)).strftime("%Y-%m-%d")
    d_plus2 = (cst + timedelta(days=2)).strftime("%Y-%m-%d")
    for path in ["/api/v2/events/live/", f"/api/v2/events/?date_from={d_yest}&date_to={d_plus2}&limit=300"]:
        try:
            j = fetch_json("https://sports.bzzoiro.com" + path, headers={"Authorization": f"Token {token}"}, timeout=12)
            evs = j if isinstance(j, list) else (j.get("results") or j.get("events") or j.get("data") or [])
            for ev in evs:
                st_raw = (ev.get("status") or "").lower()
                st = "finished" if st_raw == "finished" else ("sched" if st_raw == "notstarted" else "live")
                out.append({
                    "id": f"bsd:{ev.get('id')}",
                    "src": "BSD",
                    "league": (ev.get("league") or {}).get("name") or ev.get("league_name") or "",
                    "home": ev.get("home_team") or (ev.get("home") or {}).get("name") or "",
                    "away": ev.get("away_team") or (ev.get("away") or {}).get("name") or "",
                    "hs": ev.get("home_score"),
                    "as": ev.get("away_score"),
                    "ht": ev.get("ht_score") or "",
                    "status": st,
                    "min": f"{ev.get('current_minute')}'" if ev.get("current_minute") is not None else "",
                    "time": ev.get("event_date") or "",
                })
        except Exception:
            pass
    return out


def main():
    now_utc = datetime.now(timezone.utc)
    cst = now_utc + timedelta(hours=8)
    d_yesterday = (cst - timedelta(days=1)).strftime("%Y%m%d")
    d_today = cst.strftime("%Y%m%d")
    d_plus1 = (cst + timedelta(days=1)).strftime("%Y%m%d")
    d_plus2 = (cst + timedelta(days=2)).strftime("%Y%m%d")

    all_matches = []
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = []
        for d_espn in (d_yesterday, d_today, d_plus1, d_plus2):
            futs.extend(ex.submit(pull_espn_slug, slug, lg_cn, d_espn) for slug, lg_cn in ESPN_CORE_SLUGS)
        futs.append(ex.submit(pull_sportscore))
        futs.append(ex.submit(pull_bsd))
        for fut in as_completed(futs):
            try:
                all_matches.extend(fut.result())
            except Exception:
                pass

    # Deduplicate by normalized (home, away) keeping higher priority source (BSD > ESPN > SportScore)
    prio = {"BSD": 3, "ESPN": 2, "SportScore": 1}
    dedup = {}
    for m in all_matches:
        h = (m.get("home") or "").strip()
        a = (m.get("away") or "").strip()
        if not h or not a:
            continue
        k = f"{h.lower()}|{a.lower()}"
        if k not in dedup or prio.get(m.get("src"), 0) > prio.get(dedup[k].get("src"), 0):
            dedup[k] = m

    # Load crests.json to inline logos for home/away teams when missing
    crest_map = {}
    try:
        cp = ROOT / "crests.json"
        if cp.exists():
            crest_map = json.loads(cp.read_text(encoding="utf-8")).get("map") or {}
    except Exception:
        pass

    def norm_tn(s):
        import re, unicodedata
        s = unicodedata.normalize("NFD", s or "")
        s = "".join(c for c in s if unicodedata.category(c) != "Mn")
        return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s.lower())).strip()

    final_list = list(dedup.values())
    for m in final_list:
        if not m.get("homeLogo"):
            m["homeLogo"] = crest_map.get(norm_tn(m.get("home"))) or ""
        if not m.get("awayLogo"):
            m["awayLogo"] = crest_map.get(norm_tn(m.get("away"))) or ""
    out = {
        "updatedAt": now_utc.strftime("%Y-%m-%d %H:%M UTC"),
        "updatedIso": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "updatedCst": cst.strftime("%Y-%m-%d %H:%M"),
        "count": len(final_list),
        "liveCount": sum(1 for m in final_list if m.get("status") == "live"),
        "matches": final_list,
    }
    p = ROOT / "live_now.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: {out['count']} matches ({out['liveCount']} live), {p.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
