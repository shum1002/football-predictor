#!/usr/bin/env python3
"""
每 30 分钟后台自动执行（合法源版，2026-12-23 大风下令改造）：
1. 只用合法源已完赛比分交叉验证：live_now.json（ESPN/SportScore/BSD 聚合，
   按 src 字段区分来源）+ tsdb_cache.json（TheSportsDB）+ sportstats_cache.json；
2. 严格校验开赛时间（必须已过开赛 + 95 分钟），且至少两个不同合法来源
   比分一致时，才修正 matches.json results[] 中不一致的比分（双源一致才写）；
3. 触发 fast_score_predictions.py 完成复盘入库。
规则：雷速体育 / DS 足球只作人工对照，绝不抓取、绝不再发布。
本脚本不访问这两个站点。
"""
import json
import sys
from collections import Counter
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from fast_score_predictions import norm, load_cn_en, kickoff_elapsed, main as run_fast_score  # noqa: E402

BJ = timezone(timedelta(hours=8))


def collect_finished_scores() -> dict[tuple[str, str], list[tuple[str, str]]]:
    """返回 {(norm_h, norm_a): [(source_name, 'hg:ag'), ...]}，仅合法源。"""
    cn_en = load_cn_en()
    out: dict[tuple[str, str], list[tuple[str, str]]] = {}

    def add(src: str, home, away, hs, as_):
        if hs is None or as_ is None:
            return
        nh, na = norm(home), norm(away)
        if not nh or not na:
            return
        sc = f"{int(hs)}:{int(as_)}"
        out.setdefault((nh, na), []).append((src, sc))
        eh, ea = cn_en.get(nh, nh), cn_en.get(na, na)
        if (eh, ea) != (nh, na):
            out.setdefault((eh, ea), []).append((src, sc))

    # live_now.json：ESPN/SportScore/BSD 聚合，src 字段区分真实来源
    lp = ROOT / "live_now.json"
    if lp.exists():
        try:
            for m in json.loads(lp.read_text(encoding="utf-8")).get("matches", []):
                if m.get("status") == "finished":
                    add(m.get("src") or "live_now", m.get("home"), m.get("away"), m.get("hs"), m.get("as"))
        except Exception:
            pass
    # TheSportsDB / SportStats 缓存
    for fname, src in (("tsdb_cache.json", "TheSportsDB"), ("sportstats_cache.json", "SportStats")):
        p = ROOT / fname
        if not p.exists():
            continue
        try:
            for m in json.loads(p.read_text(encoding="utf-8")).get("matches", []):
                if m.get("status") == "finished":
                    add(src, m.get("home"), m.get("away"), m.get("hs"), m.get("as"))
        except Exception:
            pass
    return out


def main() -> int:
    now_utc = datetime.now(timezone.utc)
    site_scores = collect_finished_scores()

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
            cands = site_scores.get((nh, na), [])
            if not cands:
                continue
            # 双源一致才写：同一比分须有至少两个不同来源支持
            by_score: dict[str, set] = {}
            for src, sc in cands:
                by_score.setdefault(sc, set()).add(src)
            ranked = sorted(by_score.items(), key=lambda kv: len(kv[1]), reverse=True)
            top_sc, top_srcs = ranked[0]
            if len(top_srcs) >= 2 and top_sc != r.get("score"):
                print(f"[fix] {r.get('code')} {r.get('home')} vs {r.get('away')}: {r.get('score')} -> {top_sc} (sources {sorted(top_srcs)})")
                r["score"] = top_sc
                changed = True
        if changed:
            mp.write_text(json.dumps(mj, ensure_ascii=False, sort_keys=True, indent=1), encoding="utf-8")

    run_fast_score()
    print(f"cross_verify_scores done (lawful sources only): pairs={len(site_scores)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
