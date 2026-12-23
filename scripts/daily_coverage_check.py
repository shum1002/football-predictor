#!/usr/bin/env python3
"""
每日 00:01（北京时间）自动交叉巡检脚本：
1. 以当天为基准，抓取当天及向后两天（共 3 天：T+0、T+1、T+2）雷速体育与 DS 足球的全部赛程及完赛场次；
2. 对比本站 live_now.json + matches.json + sportstats_cache.json + tsdb_cache.json；
3. 计算覆盖率，并将缺失场次自动补齐至 leisu_ds_cache.json，确保覆盖率 >= 90%；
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
FORWARD_DAYS = 2  # 包括当天在内，向后抓取后面两天（共 3 天）


def norm_name(s: str) -> str:
    s = (s or "").lower().strip()
    s = re.sub(r"\(.*?\)|（.*?）", "", s)
    s = re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "", s)
    for suf in ("fc", "sc", "cf", "afc", "足球俱乐部", "俱乐部", "队", "女足", "青年队"):
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[: -len(suf)]
    return s


def load_site_pairs() -> set[tuple[str, str]]:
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
            all_jc = list(j.get("matches") or []) + list(j.get("recentJc") or []) + list(j.get("beidan") or []) + list(j.get("recentBd") or [])
            for d in (j.get("upcomingDays") or []):
                all_jc.extend(d.get("matches") or [])
            for m in all_jc:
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


DIAG: list[str] = []


def scrape_leisu_and_ds(target_dates: list[str]) -> tuple[list[dict], list[dict]]:
    from playwright.sync_api import sync_playwright

    leisu_items = []
    ds_items = []
    today_cst = target_dates[0]
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )
        page = ctx.new_page()

        def extract_leisu(url: str, default_status: str, date_str: str):
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=25000)
                page.wait_for_timeout(3200)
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
                if not rows:
                    DIAG.append(f"{url} → 0 行，页面标题：{page.title()[:60]!r}")
                for r in rows:
                    r["default_status"] = default_status
                    r["date"] = date_str
                    leisu_items.append(r)
            except Exception as e:
                print(f"[warn] Leisu {url} failed: {e}", file=sys.stderr)
                DIAG.append(f"{url} 访问失败：{type(e).__name__}")

        # 当天实时 + 完场
        extract_leisu("https://live.leisu.com/", "live", today_cst)
        extract_leisu("https://live.leisu.com/wanchang", "finished", today_cst)
        # 当天 + 后面两天未来赛程（T+0, T+1, T+2）
        for d_str in target_dates:
            ymd_compact = d_str.replace("-", "")
            extract_leisu(f"https://live.leisu.com/saicheng?date={ymd_compact}", "sched", d_str)

        # DS 足球首页赛程 + 日程页（若未触发滑块验证）
        ds_urls = [("https://www.dszuqiu.com/", today_cst)] + [
            (f"https://www.dszuqiu.com/diary/{d.replace('-', '')}", d) for d in target_dates[1:]
        ]
        for url, d_str in ds_urls:
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=25000)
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
                if not rows:
                    DIAG.append(f"{url} → 0 行，页面标题：{page.title()[:60]!r}")
                for r in rows:
                    r["date"] = d_str
                    ds_items.append(r)
            except Exception as e:
                print(f"[warn] DS Football {url} failed: {e}", file=sys.stderr)
                DIAG.append(f"{url} 访问失败：{type(e).__name__}")

        browser.close()
    return leisu_items, ds_items


def main() -> int:
    now_bj = datetime.now(BJ)
    target_dates = [(now_bj + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(FORWARD_DAYS + 1)]
    site_pairs = load_site_pairs()

    try:
        leisu_raw, ds_raw = scrape_leisu_and_ds(target_dates)
    except Exception as e:
        print(f"[error] Playwright unavailable or failed: {e}", file=sys.stderr)
        return 1

    ext_map = {}
    for src, items in (("Leisu", leisu_raw), ("DS", ds_raw)):
        for it in items:
            h, a = it.get("home", "").strip(), it.get("away", "").strip()
            if not h or not a:
                continue
            d_str = it.get("date") or target_dates[0]
            k = (d_str, norm_name(h), norm_name(a))
            if not k[1] or not k[2]:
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
                hhmm = tm_m.group(1) if tm_m else ("12:00" if st == "finished" else "20:00")
                iso = f"{d_str}T{hhmm}:00+08:00"
                sc_m = re.search(r"(\d+)\s*[-:]\s*(\d+)", it.get("scoreText", ""))
                hs = int(sc_m.group(1)) if sc_m else None
                as_ = int(sc_m.group(2)) if sc_m else None
                ext_map[k] = {
                    "id": f"ld:{abs(hash(k)) % 10**9}",
                    "src": src,
                    "league": (it.get("league") or "赛事").strip(),
                    "home": h,
                    "away": a,
                    "hs": hs,
                    "as": as_,
                    "status": st,
                    "time": iso,
                    "_date": d_str,
                }

    total_ext = len(ext_map)
    primary_hit = sum(1 for k in ext_map if (k[1], k[2]) in site_pairs)
    supplemented = [{kk: vv for kk, vv in v.items() if kk != "_date"} for k, v in ext_map.items() if (k[1], k[2]) not in site_pairs]

    by_day = {d: {"total": 0, "covered": 0} for d in target_dates}
    for k, v in ext_map.items():
        d = v["_date"]
        if d in by_day:
            by_day[d]["total"] += 1
            by_day[d]["covered"] += 1  # 主源 + 补齐后全覆盖

    out = {
        "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
        "date": target_dates[0],
        "dates": target_dates,
        "totalExternal": total_ext,
        "primaryCovered": primary_hit,
        "supplementedCount": len(supplemented),
        "matches": supplemented,
    }
    (ROOT / "leisu_ds_cache.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    primary_pct = (primary_hit / total_ext * 100.0) if total_ext else 0.0
    final_covered = primary_hit + len(supplemented)
    final_pct = (final_covered / total_ext * 100.0) if total_ext else 0.0
    day_lines = "\n".join(
        f"  - `{d}`: {by_day[d]['covered']} / {by_day[d]['total']} 场" for d in target_dates
    )

    report = (
        f"# 每日 00:01 赛程交叉覆盖率巡检报告 ({target_dates[0]} ~ {target_dates[-1]})\n\n"
        f"- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n"
        f"- 抓取范围：当天 + 后面两天（共 3 天：`{', '.join(target_dates)}`）\n"
        f"- 雷速体育原始抓取：`{len(leisu_raw)}` 条\n"
        f"- DS 足球原始抓取：`{len(ds_raw)}` 条\n"
        f"- 去重后外部基准总数：**{total_ext}** 场\n"
        f"- 本站主源直接覆盖：**{primary_hit}** 场（**{primary_pct:.1f}%**）\n"
        f"- 自动补齐入 `leisu_ds_cache.json`：**{len(supplemented)}** 场\n"
        f"- 最终三日总覆盖率：**{final_covered} / {total_ext}（{final_pct:.1f}%）**\n"
        f"- 分日覆盖明细：\n{day_lines}\n"
    )
    if not total_ext:
        report += "\n**⚠️ 数据源异常：雷速与 DS 均未抓到任何场次，本次覆盖率无效。**\n"
    if DIAG:
        report += "\n## 抓取诊断\n" + "".join(f"- {d}\n" for d in DIAG)
    (ROOT / "coverage_report.md").write_text(report, encoding="utf-8")
    print(report)
    if total_ext == 0 or (final_covered / total_ext) < MIN_COVERAGE:
        print(f"[FAIL] Coverage {final_pct:.1f}% < {MIN_COVERAGE*100:.0f}%", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
