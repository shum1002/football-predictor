#!/usr/bin/env python3
"""
站点健康巡检（供 GitHub Actions 定时运行，也可本地手动跑）：
1. 请求线上关键文件，确认 HTTP 200；
2. JSON 文件确认可解析且非空；
3. 检查各缓存的更新时间是否停更（matches.json > 120 分钟、其余缓存 > 48 小时视为异常；
   竞彩赔率安静时段 updatedAt 本来就会变老，所以 matches 用宽松阈值，只抓真停摆）。
只巡检仓库里实际存在的文件（文件清单以仓库 checkout 为准），
因此 elo_cache.json 等尚未生成的文件不会误报。
发现异常时以非零码退出，并把报告写到 health_report.md（供工作流创建/更新 Issue）。
"""
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = "https://shum1002.github.io/football-predictor"
ROOT = Path(__file__).resolve().parent.parent

# 文件 -> (类型, 停更阈值分钟 or None)
TARGETS = {
    "index.html": ("html", None),
    "calculator.html": ("html", None),
    "version.json": ("json", None),
    "matches.json": ("json", 120),
    "leagues_cache.json": ("json", 48 * 60),
    "football_data_cache.json": ("json", 48 * 60),
    "intl_odds_cache.json": ("json", 48 * 60),
    "elo_cache.json": ("json", 48 * 60),
}


def fetch(url: str, timeout: int = 25):
    req = urllib.request.Request(url, headers={"User-Agent": "football-predictor-health/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def parse_ts(payload: dict):
    """兼容两种时间格式：matches.json 的北京时间 'YYYY-MM-DD HH:MM' 与缓存的 UTC ISO。"""
    raw = payload.get("updatedAt") or payload.get("updated_at") or ""
    if not raw:
        return None
    raw = str(raw).strip()
    try:
        if raw.endswith("UTC"):
            dt = datetime.strptime(raw.replace(" UTC", ""), "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
            return dt
        if "T" in raw:
            return datetime.fromisoformat(raw.replace("Z", "+00:00"))
        # 无时区标注的按北京时间理解
        dt = datetime.strptime(raw, "%Y-%m-%d %H:%M")
        return dt.replace(tzinfo=timezone(timedelta(hours=8))).astimezone(timezone.utc)
    except ValueError:
        return None


def main():
    now = datetime.now(timezone.utc)
    problems = []
    lines = [f"巡检时间（UTC）：{now.strftime('%Y-%m-%d %H:%M')}", ""]
    checked = 0
    for name, (kind, stale_min) in TARGETS.items():
        if not (ROOT / name).exists():
            lines.append(f"- ⏭️ {name}：仓库中尚不存在，跳过")
            continue
        checked += 1
        url = f"{BASE}/{name}"
        try:
            status, text = fetch(url)
        except urllib.error.HTTPError as e:
            problems.append(f"{name} 返回 HTTP {e.code}")
            lines.append(f"- ❌ {name}：HTTP {e.code}")
            continue
        except Exception as e:
            problems.append(f"{name} 请求失败：{e}")
            lines.append(f"- ❌ {name}：请求失败 {e}")
            continue
        if status != 200:
            problems.append(f"{name} 返回 HTTP {status}")
            lines.append(f"- ❌ {name}：HTTP {status}")
            continue
        if kind == "html":
            if "足球" not in text:
                problems.append(f"{name} 内容异常（未找到站点标志文字）")
                lines.append(f"- ❌ {name}：内容异常")
            else:
                lines.append(f"- ✅ {name}：200，内容正常")
            continue
        # JSON
        try:
            data = json.loads(text)
        except Exception:
            problems.append(f"{name} 不是合法 JSON")
            lines.append(f"- ❌ {name}：JSON 解析失败")
            continue
        if isinstance(data, dict) and not data:
            problems.append(f"{name} 内容为空")
            lines.append(f"- ❌ {name}：内容为空")
            continue
        note = "200，JSON 正常"
        if stale_min:
            ts = parse_ts(data if isinstance(data, dict) else {})
            if ts is None:
                note += "（无更新时间字段，跳过新鲜度检查）"
            else:
                age_min = (now - ts).total_seconds() / 60.0
                if age_min > stale_min:
                    problems.append(f"{name} 已停更 {age_min:.0f} 分钟（阈值 {stale_min} 分钟）")
                    note += f"，⚠️ 已停更 {age_min:.0f} 分钟"
                else:
                    note += f"，更新于 {age_min:.0f} 分钟前"
        lines.append(f"- ✅ {name}：{note}")
    lines.append("")
    if problems:
        lines.append(f"**结论：发现 {len(problems)} 项异常**")
        for p in problems:
            lines.append(f"- {p}")
    else:
        lines.append(f"**结论：全部 {checked} 个文件正常**")
    report = "\n".join(lines) + "\n"
    (ROOT / "health_report.md").write_text(report, encoding="utf-8")
    print(report)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
