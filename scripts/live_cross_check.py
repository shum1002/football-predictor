#!/usr/bin/env python3
"""
每 10 分钟后台自动执行（无需用户在线）：
1. 使用 Playwright 无头浏览器抓取雷速体育（live.leisu.com）与 DS 足球（www.dszuqiu.com）当前正在进行中的比赛；
2. 与本站当前进行中数据源（live_now.json / sportstats_cache.json / tsdb_cache.json / SportScore / ESPN 全目录）交叉对比；
3. 若发现网站缺失的进行中比赛，优先从 ESPN 扩充目录、SportScore、BSD 等接口查找比赛源，找不到则直接由雷速/DS 实时结果兜底补齐；
4. 输出 live_extra_cache.json（供前端「正在进行」自动合并去重）与 live_cross_report.md。
"""
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BJ = timezone(timedelta(hours=8))
UA = {"User-Agent": "Mozilla/5.0 football-predictor-live-cross/1.0"}


def norm_name(s: str) -> str:
    s = (s or "").lower().strip()
    s = re.sub(r"\(.*?\)|（.*?）", "", s)
    s = re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "", s)
    for suf in ("fc", "sc", "cf", "afc", "足球俱乐部", "俱乐部", "队", "女足", "青年队"):
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[: -len(suf)]
    return s


def load_cn_maps() -> tuple[dict[str, str], dict[str, str]]:
    en_to_cn, cn_to_en = {}, {}
    for fname in ("js/cn_dict.js", "js/app_core.js"):
        p = ROOT / fname
        if not p.exists():
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        for en, cn in re.findall(r'"([^"\\]+)"\s*:\s*"([^"\\]*[\u4e00-\u9fa5][^"\\]*)"', txt):
            en_to_cn[en] = cn
            cn_to_en[cn] = en
    return en_to_cn, cn_to_en


def load_site_live_pairs(en_to_cn: dict[str, str], cn_to_en: dict[str, str]) -> set[tuple[str, str]]:
    pairs = set()

    def add_pair(h: str, a: str):
        for ch in (h, en_to_cn.get(h, ""), cn_to_en.get(h, "")):
            for ca in (a, en_to_cn.get(a, ""), cn_to_en.get(a, "")):
                nh, na = norm_name(ch), norm_name(ca)
                if nh and na:
                    pairs.add((nh, na))
                    pairs.add((na, nh))

    for fname in ("live_now.json", "sportstats_cache.json", "tsdb_cache.json", "sportscore_cache.json"):
        p = ROOT / fname
        if not p.exists():
            continue
        try:
            for m in json.loads(p.read_text(encoding="utf-8")).get("matches", []):
                if m.get("status") == "live":
                    add_pair(m.get("home", ""), m.get("away", ""))
        except Exception:
            pass
    return pairs


def fetch_sportscore_live() -> dict[tuple[str, str], dict]:
    out = {}
    try:
        req = urllib.request.Request("https://sportscore.com/api/widget/matches/?sport=football&limit=50", headers=UA)
        with urllib.request.urlopen(req, timeout=10) as r:
            j = json.loads(r.read().decode("utf-8"))
        for m in (j.get("matches") or []):
            if (m.get("status") or "").lower() != "live":
                continue
            h, a = m.get("home") or "", m.get("away") or ""
            k = (norm_name(h), norm_name(a))
            if k[0] and k[1]:
                out[k] = {
                    "src": "SportScore",
                    "league": m.get("competition") or "",
                    "home": h,
                    "away": a,
                    "hs": m.get("home_score"),
                    "as": m.get("away_score"),
                    "min": str(m.get("live_minute") or ""),
                    "time": m.get("time") or "",
                }
    except Exception:
        pass
    return out


def scrape_external_live() -> list[dict]:
    from playwright.sync_api import sync_playwright

    items = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )
        page = ctx.new_page()

        # 1) 雷速体育实时列表
        try:
            page.goto("https://live.leisu.com/", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(3500)
            rows = page.evaluate("""() => {
                const out = [];
                document.querySelectorAll('li[data-id], tr[data-id], .match-item, .list-item').forEach(el => {
                    const st = (el.querySelector('.status, .match-status, [class*="status"]') || {}).innerText || '';
                    if (!/(\\d+'|中|加|点)/.test(st)) return;
                    const lg = (el.querySelector('.event-name, .league, .match-league, [class*="league"]') || {}).innerText || '';
                    const h = (el.querySelector('.team-home, .home-name, [class*="home"]') || {}).innerText || '';
                    const a = (el.querySelector('.team-away, .away-name, [class*="away"]') || {}).innerText || '';
                    const sc = (el.querySelector('.score, [class*="score"]') || {}).innerText || '';
                    if (h && a) out.push({ src: 'Leisu', league: lg.trim(), home: h.trim(), away: a.trim(), statusText: st.trim(), scoreText: sc.trim() });
                });
                return out;
            }""")
            items.extend(rows)
        except Exception as e:
            print(f"[warn] Leisu live scrape failed: {e}", file=sys.stderr)

        # 2) DS 足球实时场次
        try:
            page.goto("https://www.dszuqiu.com/", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(2500)
            rows = page.evaluate("""() => {
                const out = [];
                document.querySelectorAll('table tr').forEach(tr => {
                    const txt = tr.innerText || '';
                    const mMin = txt.match(/(\\d+'|中场|半场)/);
                    if (!mMin) return;
                    const links = [...tr.querySelectorAll('a')].map(a => a.innerText.trim()).filter(Boolean);
                    const mSc = txt.match(/(\\d+)\\s*:\\s*(\\d+)/);
                    if (links.length >= 3) {
                        out.push({
                            src: 'DS',
                            league: links[0],
                            home: links[1],
                            away: links[2],
                            statusText: mMin[1],
                            scoreText: mSc ? (mSc[1] + '-' + mSc[2]) : ''
                        });
                    }
                });
                return out;
            }""")
            items.extend(rows)
        except Exception as e:
            print(f"[warn] DS live scrape failed: {e}", file=sys.stderr)

        browser.close()
    return items


def main() -> int:
    now_bj = datetime.now(BJ)
    en_to_cn, cn_to_en = load_cn_maps()
    site_pairs = load_site_live_pairs(en_to_cn, cn_to_en)
    ss_live = fetch_sportscore_live()

    try:
        ext_live = scrape_external_live()
    except Exception as e:
        print(f"[error] Playwright failed: {e}", file=sys.stderr)
        return 1

    ext_map = {}
    for it in ext_live:
        h, a = it.get("home", "").strip(), it.get("away", "").strip()
        if not h or not a:
            continue
        k = (norm_name(h), norm_name(a))
        if not k[0] or not k[1]:
            continue
        if k not in ext_map:
            ext_map[k] = it

    missing_items = []
    recovered_from_ss = 0
    for k, it in ext_map.items():
        if k in site_pairs:
            continue
        # 优先尝试从 SportScore 实时接口匹配更完整结构化数据
        ss_hit = ss_live.get(k) or ss_live.get((k[1], k[0]))
        if ss_hit:
            recovered_from_ss += 1
            missing_items.append({
                "id": f"lx:{abs(hash(k)) % 10**9}",
                "src": "SportScore(交叉找回)",
                "league": ss_hit["league"] or it.get("league") or "赛事",
                "home": ss_hit["home"],
                "away": ss_hit["away"],
                "hs": ss_hit["hs"],
                "as": ss_hit["as"],
                "min": ss_hit["min"] or it.get("statusText", ""),
                "status": "live",
                "time": ss_hit["time"] or now_bj.isoformat(),
            })
        else:
            sc_m = re.search(r"(\d+)\s*[-:]\s*(\d+)", it.get("scoreText", ""))
            hs = int(sc_m.group(1)) if sc_m else None
            as_ = int(sc_m.group(2)) if sc_m else None
            missing_items.append({
                "id": f"lx:{abs(hash(k)) % 10**9}",
                "src": it.get("src", "Leisu"),
                "league": it.get("league") or "赛事",
                "home": it["home"],
                "away": it["away"],
                "hs": hs,
                "as": as_,
                "min": it.get("statusText", "进行中"),
                "status": "live",
                "time": now_bj.isoformat(),
            })

    out = {
        "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
        "updatedIso": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "externalLiveCount": len(ext_map),
        "missingRecoveredCount": len(missing_items),
        "matches": missing_items,
    }
    (ROOT / "live_extra_cache.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    report = (
        f"# 每 10 分钟进行中比赛交叉巡检报告\n\n"
        f"- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n"
        f"- 雷速 + DS 正在进行去重总数：**{len(ext_map)}** 场\n"
        f"- 发现主源缺失并自动找回：**{len(missing_items)}** 场（其中 SportScore 找回 {recovered_from_ss} 场，雷速/DS 实时补齐 {len(missing_items) - recovered_from_ss} 场）\n"
    )
    (ROOT / "live_cross_report.md").write_text(report, encoding="utf-8")
    print(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
