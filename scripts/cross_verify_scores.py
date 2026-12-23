#!/usr/bin/env python3
"""
每 30 分钟后台自动执行（无需人工确认）：
1. 通过 Playwright 检索雷速体育（live.leisu.com）与 DS 足球（www.dszuqiu.com）已完赛（完/完场）比赛的实际比分；
2. 与本站已有源数据（live_now.json / matches.json）进行交叉对比；
3. 严格校验开赛时间（必须已过开赛 + 95 分钟），多数源一致时自动选用正确比分更新 matches.json results[] 并触发 fast_score_predictions.py 完成复盘入库。
"""
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from fast_score_predictions import norm, load_cn_en, kickoff_elapsed, main as run_fast_score  # noqa: E402

BJ = timezone(timedelta(hours=8))


def scrape_finished_leisu_ds() -> dict[tuple[str, str], list[tuple[str, str]]]:
    """返回 {(norm_h, norm_a): [(source_name, 'hg:ag'), ...]}"""
    out: dict[tuple[str, str], list[tuple[str, str]]] = {}
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        print(f"[warn] Playwright unavailable: {e}", file=sys.stderr)
        return out

    js_extract = """() => {
      const rows = [];
      const trs = document.querySelectorAll('tr, .match-row, [data-id]');
      for (const el of trs) {
        const txt = (el.innerText || '').trim();
        if (!txt || txt.length > 260) continue;
        if (!/完|完场|FT/i.test(txt)) continue;
        const m = txt.match(/(\\d+)\\s*[:\\-]\\s*(\\d+)/);
        if (!m) continue;
        const links = [...el.querySelectorAll('a, span')].map(x => (x.textContent || '').trim()).filter(t => t.length >= 2 && t.length <= 24 && !/^\\d+$/.test(t));
        if (links.length >= 2) {
          rows.push({ text: txt, score: m[1] + ':' + m[2], parts: links.slice(0, 6) });
        }
      }
      return rows.slice(0, 200);
    }"""

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
        for src_name, url in [("Leisu", "https://live.leisu.com/"), ("DS", "https://www.dszuqiu.com/")]:
            page = ctx.new_page()
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=20000)
                page.wait_for_timeout(3500)
                rows = page.evaluate(js_extract)
                for r in rows:
                    parts = [x for x in r.get("parts", []) if not re.search(r"完|场|FT|[:\-]", x)]
                    if len(parts) >= 2:
                        nh, na = norm(parts[-2]), norm(parts[-1])
                        if nh and na:
                            out.setdefault((nh, na), []).append((src_name, r["score"]))
            except Exception as e:
                print(f"[warn] {src_name} scrape failed: {e}", file=sys.stderr)
            finally:
                page.close()
        browser.close()
    return out


def main() -> int:
    now_utc = datetime.now(timezone.utc)
    cn_en = load_cn_en()
    ext_scores = scrape_finished_leisu_ds()

    # Collect existing finished scores from live_now.json
    site_scores: dict[tuple[str, str], list[tuple[str, str]]] = {}
    lp = ROOT / "live_now.json"
    if lp.exists():
        try:
            for m in json.loads(lp.read_text(encoding="utf-8")).get("matches", []):
                if m.get("status") == "finished" and m.get("hs") is not None and m.get("as") is not None:
                    nh, na = norm(m.get("home")), norm(m.get("away"))
                    sc = f"{int(m['hs'])}:{int(m['as'])}"
                    if nh and na:
                        site_scores.setdefault((nh, na), []).append((m.get("src", "Site"), sc))
                        eh, ea = cn_en.get(nh, nh), cn_en.get(na, na)
                        site_scores.setdefault((eh, ea), []).append((m.get("src", "Site"), sc))
        except Exception:
            pass

    # Cross-verify matches.json results[] and pending entries in predictions_log.json
    mp = ROOT / "matches.json"
    if mp.exists():
        mj = json.loads(mp.read_text(encoding="utf-8"))
        results = mj.get("results") or []
        changed = False
        for r in results:
            if not kickoff_elapsed(r, now_utc):
                continue
            nh, na = norm(r.get("home")), norm(r.get("away"))
            if not nh or not na:
                continue
            cands = list(ext_scores.get((nh, na), [])) + list(site_scores.get((nh, na), []))
            if not cands:
                continue
            counts = Counter(sc for _, sc in cands)
            top_sc, top_n = counts.most_common(1)[0]
            if top_n >= 2 and top_sc != r.get("score"):
                print(f"[fix] {r.get('code')} {r.get('home')} vs {r.get('away')}: {r.get('score')} -> {top_sc} (consensus {top_n})")
                r["score"] = top_sc
                changed = True
        if changed:
            mp.write_text(json.dumps(mj, ensure_ascii=False, sort_keys=True, indent=1), encoding="utf-8")

    # Run fast_score_predictions with strict kickoff_elapsed guard
    run_fast_score()
    print(f"cross_verify_scores done: ext_pairs={len(ext_scores)}, site_pairs={len(site_scores)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
