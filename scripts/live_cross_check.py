#!/usr/bin/env python3
"""
每 10 分钟后台自动执行（无需用户在线）：
1. 只用合法数据源：SportScore 官方开发者 feed 的进行中比赛；
2. 与本站当前进行中数据源（live_now.json / sportstats_cache.json / tsdb_cache.json）交叉对比；
3. 主源缺失的进行中比赛以 SportScore 数据补齐（标注来源）；
4. 输出 live_extra_cache.json（供前端「正在进行」自动合并去重）与 live_cross_report.md。
规则（大风 2026-12-10 定、2026-12-23 重申）：雷速体育 / DS 足球只作人工对照，
绝不抓取、绝不再发布。本脚本不访问这两个站点。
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


def main() -> int:
    now_bj = datetime.now(BJ)
    en_to_cn, cn_to_en = load_cn_maps()
    site_pairs = load_site_live_pairs(en_to_cn, cn_to_en)
    ss_live = fetch_sportscore_live()

    missing_items = []
    for k, ss_hit in ss_live.items():
        if k in site_pairs or (k[1], k[0]) in site_pairs:
            continue
        missing_items.append({
            "id": f"lx:{abs(hash(k)) % 10**9}",
            "src": "SportScore",
            "league": ss_hit["league"] or "赛事",
            "home": ss_hit["home"],
            "away": ss_hit["away"],
            "hs": ss_hit["hs"],
            "as": ss_hit["as"],
            "min": ss_hit["min"] or "进行中",
            "status": "live",
            "time": ss_hit["time"] or now_bj.isoformat(),
        })

    out = {
        "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
        "updatedIso": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "externalLiveCount": len(ss_live),
        "missingRecoveredCount": len(missing_items),
        "matches": missing_items,
    }
    (ROOT / "live_extra_cache.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    report = (
        f"# 每 10 分钟进行中比赛交叉巡检报告（合法源）\n\n"
        f"- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n"
        f"- SportScore 进行中总数：**{len(ss_live)}** 场\n"
        f"- 主源缺失并以 SportScore 补齐：**{len(missing_items)}** 场\n"
        f"- 雷速/DS：按规则只作人工对照，本脚本不抓取、不再发布。\n"
    )
    (ROOT / "live_cross_report.md").write_text(report, encoding="utf-8")
    print(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
