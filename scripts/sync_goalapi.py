#!/usr/bin/env python3
"""
GOAL API（goal-api.com）免费档接入：1,000 次/天（月 30,000），免绑卡。
实测契约（2026-12-09 真实 200 响应核实）：
  基址：https://api.goal-api.com/v1（OpenAPI servers 字段；官网域名 /api 前缀亦可代理）
  鉴权：Authorization: Bearer <key>（X-API-Key 不可用）
  限额头：x-ratelimit-limit / x-ratelimit-remaining（DAILY）
  分页：limit（1..100）+ offset，响应带 pagination{total,hasMore}
  关键端点：
    GET /fixtures/date/{YYYY-MM-DD}        当日全部比赛（日期为 UTC 日）
    GET /fixtures?leagueId=&from=&to=      按联赛+日期段查赛程
    GET /leagues?limit=&offset=           联赛目录（id 为 cuid，须按名称+国家解析）
    GET /leagues/{id}/standings           积分榜（overallLeague* 为字符串字段）
    GET /fixtures/live、/fixtures/{id}/events|lineups|statistics、/h2h/... 等免费档同可用
用今日比赛 feed 对 matches.json 竞彩赛程做交叉核对，并拉主要联赛积分榜+近期
赛程赛果，写 goalapi_cache.json（核对结构同 sportscore_cache.json；联赛结构同
sportmonks_cache.json，前端 openLeague 兜底链尾消费）。
凭证通过环境变量 GOALAPI_KEY 注入，未配置时自动跳过不报错。
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

BASE = "https://api.goal-api.com/v1"

# (GOAL API 联赛名, 国家名, 本站 AF 联赛 id)——id 为 cuid 不稳定，按名+国家动态解析
LEAGUE_MAP = [
    ("Premier League", "England", 39),
    ("La Liga", "Spain", 140),
    ("Serie A", "Italy", 135),
    ("Bundesliga", "Germany", 78),
    ("Ligue 1", "France", 61),
    ("UEFA Champions League", "Europe", 2),
    ("UEFA Europa League", "Europe", 3),
    ("Eredivisie", "Netherlands", 88),
    ("Primeira Liga", "Portugal", 94),
    ("Championship", "England", 40),
    ("Chinese Super League", "China PR", 169),
    ("Superliga", "Denmark", 119),
    ("Premiership", "Scotland", 179),
]


def get(path, key):
    req = urllib.request.Request(
        f"{BASE}{path}",
        headers={"Authorization": f"Bearer {key}", "User-Agent": "football-predictor-sync/1.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode("utf-8"))


def get_all(path, key, max_pages=10):
    """按 limit/offset 翻页拉全量（path 不带分页参数）。"""
    out, off = [], 0
    sep = "&" if "?" in path else "?"
    for _ in range(max_pages):
        j = get(f"{path}{sep}limit=100&offset={off}", key)
        data = j.get("data") or []
        out += data
        pg = j.get("pagination") or {}
        if not data or not pg.get("hasMore"):
            break
        off += len(data)
    return out


def fx_row(m):
    ko = m.get("kickoffUtc") or ""
    return {
        "date": (m.get("matchDate") or ko[:10] or ""),
        "time": (ko[11:16] if len(ko) >= 16 else (m.get("matchTime") or "")),
        "round": m.get("matchRound") or "",
        "home": m.get("homeTeamName") or "",
        "away": m.get("awayTeamName") or "",
        "hg": m.get("homeTeamFtScore", m.get("homeTeamScore")),
        "ag": m.get("awayTeamFtScore", m.get("awayTeamScore")),
    }


def main():
    key = os.environ.get("GOALAPI_KEY")
    if not key:
        print("[SKIP] GOALAPI_KEY not set", file=sys.stderr)
        return
    now_utc = datetime.now(timezone.utc)
    today = now_utc.date()

    # 1) 交叉核对：竞彩场次横跨北京今日与次日凌晨，取 UTC 昨/今/明三日 feed 覆盖
    remote = set()
    for delta in (-1, 0, 1):
        d = (today + timedelta(days=delta)).isoformat()
        try:
            for m in get_all(f"/fixtures/date/{d}", key):
                h, a = m.get("homeTeamName") or "", m.get("awayTeamName") or ""
                if h and a:
                    remote.add((norm(h), norm(a)))
        except Exception as e:
            print(f"[WARN] goalapi fixtures {d} -> {e}", file=sys.stderr)
    pairs = jc_pairs()
    hit = {(h, a) for (h, a) in pairs
           if any((h in rh or rh in h) and (a in ra or ra in a) for rh, ra in remote)}

    # 2) 联赛目录 → 按（名，国家）解析 cuid
    try:
        all_leagues = get_all("/leagues", key)
    except Exception as e:
        print(f"[WARN] goalapi leagues -> {e}", file=sys.stderr)
        all_leagues = []
    by_key = {}
    for lg in all_leagues:
        by_key.setdefault(((lg.get("name") or "").lower(), (lg.get("countryName") or "").lower()), lg)

    # 3) 主要联赛积分榜 + 近期赛果/后续赛程
    leagues = {}
    frm = (today - timedelta(days=14)).isoformat()
    to = (today + timedelta(days=21)).isoformat()
    for name, country, af_id in LEAGUE_MAP:
        lg = by_key.get((name.lower(), country.lower()))
        if not lg:
            print(f"[WARN] goalapi league not found: {name}/{country}", file=sys.stderr)
            continue
        gid = lg["id"]
        entry = {"season": lg.get("season") or "", "name": name, "standings": [], "recent": [], "upcoming": []}
        try:
            sj = get(f"/leagues/{gid}/standings", key)
            raw = sj.get("data") or []
            # 分阶段联赛（丹超/苏超等）会同时返回 Current/冠军组/保级组多段，
            # 优先取 stageName=Current 的总榜，无则取行数最多的一段
            stages = {}
            for r in raw:
                stages.setdefault(r.get("stageName") or "", []).append(r)
            if stages:
                raw = stages.get("Current") or max(stages.values(), key=len)
            rows = []
            for r in raw:
                def iv(k):
                    try:
                        return int(r.get(k) or 0)
                    except (TypeError, ValueError):
                        return 0
                rows.append({
                    "position": iv("overallLeaguePosition"),
                    "team_name": r.get("teamName") or (r.get("team") or {}).get("name") or "",
                    "played": iv("overallLeaguePlayed"), "won": iv("overallLeagueW"),
                    "drawn": iv("overallLeagueD"), "lost": iv("overallLeagueL"),
                    "gf": iv("overallLeagueGF"), "ga": iv("overallLeagueGA"),
                    "pts": iv("overallLeaguePTS"), "form": "",
                })
            rows.sort(key=lambda x: x["position"] or 999)
            entry["standings"] = [r for r in rows if r["team_name"]]
        except Exception as e:
            print(f"[WARN] goalapi standings {name} -> {e}", file=sys.stderr)
        try:
            fxs = get_all(f"/fixtures?leagueId={gid}&from={frm}&to={to}", key, max_pages=6)
            done, todo = [], []
            for m in fxs:
                row = fx_row(m)
                if not row["home"] or not row["away"]:
                    continue
                if (m.get("matchStatus") or "") in ("FINISHED", "FT", "AET", "PEN"):
                    done.append(row)
                elif (m.get("matchStatus") or "") in ("SCHEDULED", "TIMED", "POSTPONED"):
                    todo.append(row)
            done.sort(key=lambda x: (x["date"], x["time"]), reverse=True)
            todo.sort(key=lambda x: (x["date"], x["time"]))
            entry["recent"] = done[:15]
            entry["upcoming"] = todo[:20]
        except Exception as e:
            print(f"[WARN] goalapi fixtures {name} -> {e}", file=sys.stderr)
        if entry["standings"] or entry["recent"] or entry["upcoming"]:
            leagues[str(af_id)] = entry

    out = {
        "updatedAt": now_utc.strftime("%Y-%m-%d %H:%M UTC"),
        "source": "GOAL API",
        "checked": len(pairs), "matched": len(hit),
        "mismatches": [{"home": pairs[k][0], "away": pairs[k][1]}
                       for k in sorted(set(pairs) - hit)][:20],
        "leagues": leagues,
    }
    p = ROOT / "goalapi_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(hit)}, "
          f"leagues {sorted(leagues, key=lambda x: int(x))}.")


if __name__ == "__main__":
    main()
