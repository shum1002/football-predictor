#!/usr/bin/env python3
"""
SportStatsAPI（sportstatsapi.com）长尾联赛补充源。
背景：2026-12-09 雷速对照巡检发现本站直播列表缺印尼超/印尼丁级联赛/柬杯/缅甸联/
日职丙/欧青联等长尾场次。SportStatsAPI 官方目录（GET /api/v1/soccer/leagues，
2262 个赛事）含 Indonesia: Super League（l3z）等目标联赛；实测其当日赛程与
直播端点能查到 Arema FC vs Java United、PSIM Yogyakarta vs PSS Sleman（均为
HT、带事件、updated_at 与拉取时刻差 <1 分钟），属真实直播覆盖，故接入为
继 SportScore / TheSportsDB 之后的第三层长尾补充（前端双键去重）。

Key：环境变量 SPORTSTATS_API_KEY（Authorization: Bearer）。无公开测试 Key，
未设置直接报错退出，禁止把 Key 写进任何文件。
调用纪律：免费档 100 次/天、5 次/分钟。单次运行硬顶 3 次调用、间隔 12.5s：
  1) /soccer/matches/live —— 全部进行中场次（长尾联赛的主增量）
  2) /soccer/matches?date=<UTC今日>&league_id=l3z —— 印尼超全日（赛程/赛果）
  3) /soccer/matches?date=<UTC今日>&league_id=lee —— 柬埔寨杯全日（TSDB 该杯
     数据停滞，实测为缺口）
建议节奏：每小时 1 次（24×3=72 次/天，留余量）；晚间可加密到 30 分钟，
但全天总运行次数须 ≤33 次以守 100 次/天。
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEY = os.environ.get("SPORTSTATS_API_KEY", "")
BASE = "https://api.sportstatsapi.com/api/v1"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0"}
MAX_CALLS = 3
DAY_LEAGUES = ("l3z", "lee")  # 印尼超、柬埔寨杯

_calls = [0]
_ok = [False]  # 任一调用成功取到数据即为 True；全部失败时用于拒绝空覆盖


def get(path):
    _calls[0] += 1
    if _calls[0] > MAX_CALLS:
        raise RuntimeError(f"call cap {MAX_CALLS} exceeded")
    if _calls[0] > 1:
        time.sleep(12.5)  # 免费档 5 次/分钟
    req = urllib.request.Request(
        f"{BASE}{path}",
        headers={"Authorization": f"Bearer {KEY}", **UA},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read().decode("utf-8"))
    _ok[0] = True
    return data


def status_of(m):
    sc = (m.get("status_code") or "").strip().lower()
    st = (m.get("status") or "").strip()
    if sc in ("live", "halftime", "inprogress", "in_progress", "in-play"):
        return "live"
    if sc in ("finished", "ft", "ended", "complete", "completed"):
        return "finished"
    if sc in ("scheduled", "notstarted", "not_started", "ns"):
        return "upcoming"
    if st in ("FT", "AET", "AP", "PEN"):
        return "finished"
    if st == "HT" or st.isdigit():
        return "live"
    # 兜底：已开赛 3 小时以上且有比分视为完赛
    try:
        ko = datetime.fromisoformat((m.get("start_at") or "").replace("Z", "+00:00"))
        if (datetime.now(timezone.utc) - ko).total_seconds() > 3 * 3600 and \
                (m.get("home_team") or {}).get("score") is not None:
            return "finished"
    except Exception:
        pass
    return "upcoming"


def to_item(m):
    h, a = m.get("home_team") or {}, m.get("away_team") or {}
    st = (m.get("status") or "").strip()
    prog = st if st.isdigit() else ""
    if not prog and isinstance(m.get("minute"), (int, float)):
        prog = str(int(m["minute"]))
    hs, as_ = h.get("score"), a.get("score")
    return {
        "id": str(m.get("code") or ""),
        "leagueId": str(m.get("league_code") or ""),
        "league": m.get("league_name") or "",
        "home": h.get("display_name") or h.get("name") or "",
        "away": a.get("display_name") or a.get("name") or "",
        "hs": int(hs) if isinstance(hs, (int, float)) else None,
        "as": int(as_) if isinstance(as_, (int, float)) else None,
        "status": status_of(m),
        "statusTxt": st,
        "progress": prog,
        "time": m.get("start_at") or "",
        "round": m.get("round") or "",
        "homeBadge": "",
        "awayBadge": "",
        "leagueBadge": "",
        "venue": m.get("venue") or "",
    }


def main():
    if not KEY:
        print("ERROR: SPORTSTATS_API_KEY not set", file=sys.stderr)
        sys.exit(1)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    by_id = {}
    for lid in DAY_LEAGUES:
        try:
            j = get(f"/soccer/matches?date={today}&league_id={lid}")
            for m in (j.get("data") or []):
                it = to_item(m)
                if it["id"] and it["home"] and it["away"]:
                    by_id[it["id"]] = it
        except Exception as ex:
            print(f"[WARN] sportstats league {lid} -> {ex}", file=sys.stderr)
    try:
        j = get("/soccer/matches/live")
        for m in (j.get("data") or []):
            it = to_item(m)
            if it["id"] and it["home"] and it["away"]:
                by_id[it["id"]] = it  # 直播端点数据更新鲜，覆盖当日赛程条目
    except Exception as ex:
        print(f"[WARN] sportstats live -> {ex}", file=sys.stderr)

    items = sorted(by_id.values(), key=lambda x: (x["time"] or "", x["leagueId"]))
    if not items and not _ok[0]:
        # 额度耗尽/接口不可达防护：本次全部调用失败时，拒绝用空结果覆盖已有
        # 缓存，避免空缓存被推上线导致直播列表清空（2026-12-09 21:12 实测
        # /live 与当日赛程端点均返回 402 PAYMENT_REQUIRED）。退出码 2 供
        # 小时同步任务识别并上报，不静默当作无变化。
        print("REFUSE empty overwrite: all SportStats calls failed; "
              "keeping existing cache.", file=sys.stderr)
        sys.exit(2)
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SportStatsAPI",
        "matches": items,
    }
    p = ROOT / "sportstats_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    live = [i for i in items if i["status"] == "live"]
    print(f"Wrote {p}: {len(items)} matches ({len(live)} live), {_calls[0]} calls.")
    for i in live:
        print(f"  LIVE {i['league']}: {i['home']} {i['hs']}-{i['as']} {i['away']} ({i['statusTxt']})")


if __name__ == "__main__":
    main()
