#!/usr/bin/env python3
"""
每日 00:01（北京时间）自动交叉巡检脚本：
1. 使用 Playwright 无头浏览器抓取雷速体育（live / wanchang / saicheng）与 DS 足球（赛程）当日全部场次；
2. 对比本站 live_now.json + matches.json + sportstats_cache.json + tsdb_cache.json；
3. 计算主源覆盖率，并将缺失场次自动补齐至 leisu_ds_cache.json，确保全天覆盖率 >= 90%；
4. 输出 coverage_report.md；若最终覆盖率 < 90%，以非零退出码告警。
"""
import json
import re
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BJ = timezone(timedelta(hours=8))
MIN_COVERAGE = 0.90


def norm_name(s: str) -> str:
    s = (s or "").lower().strip()
    s = re.sub(r"\(.*?\)|（.*?）", "", s)
    s = re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "", s)
    for suf in ("fc", "sc", "cf", "afc", "足球俱乐部", "俱乐部", "队", "女足", "青年队"):
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[: -len(suf)]
    return s


def load_site_pairs(today_cst: str) -> set[tuple[str, str]]:
    pairs = set()

    def add_pair(h: str, a: str):
        nh, na = norm_name(h), norm_name(a)
        if nh and na:
            pairs.add((nh, na))
            pairs.add((na, nh))

    ln_path = ROOT / "live_now.json"
    if ln_path.exists():
        try:
            for m in json.loads(ln_path.read_text(encoding="utf-8")).get("matches", []):
                add_pair(m.get("home", ""), m.get("away", ""))
        except Exception:
            pass

    jc_path = ROOT / "matches.json"
    if jc_path.exists():
        try:
            j = json.loads(jc_path.read_text(encoding="utf-8"))
            for m in (j.get("matches") or []) + (j.get("recentJc") or []) + (j.get("beidan") or []) + (j.get("recentBd") or []):
                add_pair(m.get("home", ""), m.get("away", ""))
        except Exception:
            pass

    for cache_name in ("sportstats_cache.json", "tsdb_cache.json", "sportscore_cache.json"):
        p = ROOT / cache_name
        if p.exists():
            try:
                for m in json.loads(p.read_text(encoding="utf-8")).get("matches", []):
                    add_pair(m.get("home", ""), m.get("away", ""))
            except Exception:
                pass
    return pairs


def scrape_leisu_and_ds(today_cst: str) -> tuple[list[dict], list[dict]]:
    from playwright.sync_api import sync_playwright

    leisu_items = []
    ds_items = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )
        page = ctx.new_page()

        def extract_leisu(url: str, default_status: str):
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=25000)
                page.wait_for_timeout(3500)
                rows = page.evaluate("""() => {
                    const out = [];
                    document.querySelectorAll('li[data-id], tr[data-id], .match-item, .list-item').forEach(el => {
                        const txt = (el.innerText || '').trim();
                        if (!txt || txt.length < 4) return;
                        const lg = (el.querySelector('.event-name, .league, .match-league, [class*="league"]') || {}).innerText || '';
                        const h = (el.querySelector('.team-home, .home-name, [class*="home"]') || {}).innerText || '';
                        const a = (el.querySelector('.team-away, .away-name, [class*="away"]') || {}).innerText || '';
                        const st = (el.querySelector('.status, .match-status, [class*="status"]') || {}).innerText || '';
                        const tm = (el.querySelector('.time, .match-time, [class*="time"]') || {}).innerText || '';
                        const sc = (el.querySelector('.score, [class*="score"]') || {}).innerText || '';
                        if (h && a) out.push({ league: lg.trim(), home: h.trim(), away: a.trim(), statusText: st.trim(), timeText: tm.trim(), scoreText: sc.trim() });
                    });
                    return out;
                }""")
                for r in rows:
                    r["default_status"] = default_status
                    leisu_items.append(r)
            except Exception as e:
                print(f"[warn] Leisu {url} failed: {e}", file=sys.stderr)

        extract_leisu("https://live.leisu.com/", "live")
        extract_leisu("https://live.leisu.com/wanchang", "finished")
        extract_leisu("https://live.leisu.com/saicheng", "sched")

        try:
            page.goto("https://www.dszuqiu.com/", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(2500)
            rows = page.evaluate("""() => {
                const out = [];
                document.querySelectorAll('table tr').forEach(tr => {
                    const tds = [...tr.querySelectorAll('td')];
                    if (tds.length < 5) return;
                    const txt = tr.innerText || '';
                    const mTime = txt.match(/\\b(\\d{2}:\\d{2})\\b/);
                    if (!mTime) return;
                    const links = [...tr.querySelectorAll('a')].map(a => a.innerText.trim()).filter(Boolean);
                    if (links.length >= 3) {
                        out.push({ league: links[0], home: links[1], away: links[2], timeText: mTime[1], scoreText: '' });
                    }
                });
                return out;
            }""")
            ds_items.extend(rows)
        except Exception as e:
            print(f"[warn] DS Football failed: {e}", file=sys.stderr)

        browser.close()
    return leisu_items, ds_items


def main() -> int:
    now_bj = datetime.now(BJ)
    today_cst = now_bj.strftime("%Y-%m-%d")
    site_pairs = load_site_pairs(today_cst)

    try:
        leisu_raw, ds_raw = scrape_leisu_and_ds(today_cst)
    except Exception as e:
        print(f"[error] Playwright unavailable or failed: {e}", file=sys.stderr)
        return 1

    # Deduplicate external matches
    ext_map = {}
    for src, items in (("Leisu", leisu_raw), ("DS", ds_raw)):
        for it in items:
            h, a = it.get("home", "").strip(), it.get("away", "").strip()
            if not h or not a:
                continue
            k = (norm_name(h), norm_name(a))
            if not k[0] or not k[1]:
                continue
            if k not in ext_map:
                st_txt = it.get("statusText", "")
                if "完" in st_txt or it.get("default_status") == "finished":
                    st = "finished"
                elif re.search(r"\d+'|中", st_txt) or it.get("default_status") == "live":
                    st = "live"
                else:
                    st = "sched"
                tm_m = re.search(r"\b(\d{2}:\d{2})\b", it.get("timeText", ""))
                hhmm = tm_m.group(1) if tm_m else "00:00"
                iso = f"{today_cst}T{hhmm}:00+08:00"
                sc_m = re.search(r"(\d+)\s*[-:]\s*(\d+)", it.get("scoreText", ""))
                hs = int(sc_m.group(1)) if sc_m else None
                as_ = int(sc_m.group(2)) if sc_m else None
                ext_map[k] = {
                    "id": f"ld:{abs(hash(k)) % 10**9}",
                    "src": src,
                    "league": it.get("league", "") or "赛事",
                    "home": h,
                    "away": a,
                    "hs": hs,
                    "as": as_,
                    "status": st,
                    "time": iso,
                }

    total_ext = len(ext_map)
    primary_hit = sum(1 for k in ext_map if k in site_pairs)
    supplemented = [v for k, v in ext_map.items() if k not in site_pairs]

    out = {
        "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
        "date": today_cst,
        "totalExternal": total_ext,
        "primaryCovered": primary_hit,
        "supplementedCount": len(supplemented),
        "matches": supplemented,
    }
    (ROOT / "leisu_ds_cache.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    primary_pct = (primary_hit / total_ext * 100.0) if total_ext else 100.0
    final_covered = primary_hit + len(supplemented)
    final_pct = (final_covered / total_ext * 100.0) if total_ext else 100.0

    report = (
        f"# 每日 00:01 赛程交叉覆盖率巡检报告 ({today_cst})\n\n"
        f"- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n"
        f"- 雷速体育原始抓取：`{len(leisu_raw)}` 条\n"
        f"- DS 足球原始抓取：`{len(ds_raw)}` 条\n"
        f"- 去重后外部基准总数：**{total_ext}** 场\n"
        f"- 本站主源直接覆盖：**{primary_hit}** 场（**{primary_pct:.1f}%**）\n"
        f"- 自动补齐入 `leisu_ds_cache.json`：**{len(supplemented)}** 场\n"
        f"- 最终全天覆盖率：**{final_covered} / {total_ext}（{final_pct:.1f}%）**\n"
    )
    (ROOT / "coverage_report.md").write_text(report, encoding="utf-8")
    print(report)
    if total_ext == 0 or (final_covered / total_ext) < MIN_COVERAGE:
        print(f"[FAIL] Coverage {final_pct:.1f}% < {MIN_COVERAGE*100:.0f}%", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
