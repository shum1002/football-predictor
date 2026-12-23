#!/usr/bin/env python3
"""
每日 00:01（北京时间）赛程覆盖巡检（合法源版，2026-12-23 大风下令改造）：
1. 以当天为基准统计当天 + 后两天（共 3 天）本站合法源赛程覆盖：
   live_now.json（ESPN/SportScore/BSD 聚合）+ matches.json（竞足/北单）
   + sportstats_cache.json + tsdb_cache.json；
2. 输出 coverage_report.md，并把 leisu_ds_cache.json 保持为空结构
   （前端 fetchLeisuDs 兼容保留，不再写入任何抓取数据）；
3. 覆盖场次为 0 时以非零退出码告警（主源全挂）。
规则：雷速体育 / DS 足球只作人工对照，绝不抓取、绝不再发布。
本脚本不访问这两个站点。
"""
import json
import re
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BJ = timezone(timedelta(hours=8))
FORWARD_DAYS = 2  # 包括当天在内，向后两天（共 3 天）


def norm_name(s: str) -> str:
    s = (s or "").lower().strip()
    s = re.sub(r"\(.*?\)|（.*?）", "", s)
    s = re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "", s)
    for suf in ("fc", "sc", "cf", "afc", "足球俱乐部", "俱乐部", "队", "女足", "青年队"):
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[: -len(suf)]
    return s


def load_matches(fname: str) -> list[dict]:
    p = ROOT / fname
    if not p.exists():
        return []
    try:
        return json.loads(p.read_text(encoding="utf-8")).get("matches", []) or []
    except Exception:
        return []


def match_date_cst(m: dict) -> str:
    t = str(m.get("time") or m.get("kickoff") or "")
    try:
        dt = datetime.fromisoformat(t.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BJ)
        return dt.astimezone(BJ).strftime("%Y-%m-%d")
    except Exception:
        return t[:10]


def main() -> int:
    now_bj = datetime.now(BJ)
    target_dates = [(now_bj + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(FORWARD_DAYS + 1)]

    sources = {
        "live_now.json（ESPN/SportScore/BSD）": load_matches("live_now.json"),
        "sportstats_cache.json": load_matches("sportstats_cache.json"),
        "tsdb_cache.json（TheSportsDB）": load_matches("tsdb_cache.json"),
    }
    # 竞足/北单在售场次
    jc_items = []
    jc_path = ROOT / "matches.json"
    if jc_path.exists():
        try:
            j = json.loads(jc_path.read_text(encoding="utf-8"))
            jc_items = list(j.get("matches") or []) + list(j.get("beidan") or [])
            for d in (j.get("upcomingDays") or []):
                jc_items.extend(d.get("matches") or [])
        except Exception:
            pass
    sources["matches.json（竞足+北单）"] = jc_items

    by_day = {d: set() for d in target_dates}
    per_source = {}
    for name, items in sources.items():
        pairs = set()
        for m in items:
            h, a = norm_name(m.get("home", "")), norm_name(m.get("away", ""))
            if not h or not a:
                continue
            d = match_date_cst(m)
            pairs.add((h, a))
            if d in by_day:
                by_day[d].add((h, a))
        per_source[name] = len(pairs)

    total = sum(len(v) for v in by_day.values())

    # leisu_ds_cache.json 保持空结构：前端兼容，不再承载抓取数据
    out = {
        "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
        "date": target_dates[0],
        "dates": target_dates,
        "totalExternal": 0,
        "primaryCovered": total,
        "supplementedCount": 0,
        "matches": [],
    }
    (ROOT / "leisu_ds_cache.json").write_text(
        json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    src_lines = "\n".join(f"  - {name}：{n} 场（去重）" for name, n in per_source.items())
    day_lines = "\n".join(f"  - `{d}`: {len(by_day[d])} 场" for d in target_dates)
    report = (
        f"# 每日 00:01 赛程覆盖巡检报告（合法源，{target_dates[0]} ~ {target_dates[-1]}）\n\n"
        f"- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n"
        f"- 统计范围：当天 + 后面两天（共 3 天：`{', '.join(target_dates)}`）\n"
        f"- 各合法源场次：\n{src_lines}\n"
        f"- 三日去重覆盖合计：**{total}** 场\n"
        f"- 分日明细：\n{day_lines}\n"
        f"- 雷速/DS：按规则只作人工对照，不抓取、不再发布；`leisu_ds_cache.json` 保持空结构。\n"
    )
    if total == 0:
        report += "\n**⚠️ 数据源异常：合法源三日覆盖为 0 场，请检查 live_now 同步。**\n"
    (ROOT / "coverage_report.md").write_text(report, encoding="utf-8")
    print(report)
    return 0 if total > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
