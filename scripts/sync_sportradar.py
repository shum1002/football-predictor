#!/usr/bin/env python3
"""
Sportradar Soccer 试用（2026-12-09 至 2027-01-08，Quota 1,000 次总量，QPS 1）
交叉核对接入 —— 含 Soccer Base + Soccer Extended Base 两包。本脚本只做赛程
交叉核对与覆盖评估，前端仅在竞彩页交叉核对行展示命中计数。

实测契约（2026-12-09 验证，文档 developer.sportradar.com Soccer API v4）：
- 基址 https://api.sportradar.com/soccer/{access_level}/v4/{locale}/ ，鉴权为查询参数 api_key
- access_level 试用为 trial；locale zh 可用（联赛/队名有中文），本脚本用 en 与站内 JC_EN 口径统一
- GET /schedules/{YYYY-MM-DD}/schedules.json  指定 UTC 日全部赛程（约 130–200 场/天）
  结构：schedules[] -> {sport_event:{start_time, sport_event_context.competition,
  competitors[]（qualifier=home/away）}, sport_event_status:{status}}
- GET /competitions.json（1,285 个联赛，含欧冠/欧联/五大联赛/日职J1/韩K1/中超）
- GET /seasons/{season_id}/standings.json  Base 包可用（欧冠 26/27 实测 200）
凭证通过环境变量 SPORTRADAR_API_KEY 注入，未配置时自动跳过不报错。
QPS 1 纪律：请求间隔 1.2 秒；单次运行仅按竞彩覆盖的 UTC 日期逐日拉取（通常 2 次调用）。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from sync_soccerdataapi import jc_pairs, norm  # 复用同一套竞彩队名解析/归一口径

ACCESS = os.environ.get("SPORTRADAR_ACCESS", "trial")
BASE = f"https://api.sportradar.com/soccer/{ACCESS}/v4/en"
UA = {"User-Agent": "Mozilla/5.0 football-predictor-sync/1.0", "Accept": "application/json"}
# 青年/女足/预备队赛事会与一线队同名撞车（如 UEFA Youth League 同日同对阵），配对前剔除
BAD_COMP = ("youth", "women", "u17", "u19", "u20", "u21", "u23", "junioren", "reserve", "amateur")
BAD_TEAM = ("u19", "u20", "u21", "u23", "(w)", "women", "youth", "reserve")


def norm2(s):
    """在站内 norm 基础上统一 ø→o 与 saint/st 缩写差异。"""
    return norm(s).replace("ø", "o").replace("saint", "st")


FILLER = {"de", "rc", "the", "van", "von", "der", "di", "le", "af"}


def drop_fillers(name):
    """去掉队名中的虚词 token（如 RC Celta de Vigo 的 rc/de），否则拼接归一后子串配对会被打断。"""
    return " ".join(t for t in str(name).split() if t.lower().strip(".,") not in FILLER)


def key_variants(name):
    """生成归一键集合：原名、去虚词、以及 Sportradar 用 oe 转写 ø 时的 oe→o 变体（Bodoe/Glimt）。"""
    ks = set()
    for form in (name, drop_fillers(name)):
        k = norm2(form)
        ks.add(k)
        ks.add(k.replace("oe", "o"))
    return ks


def get(path, key, tries=2):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(f"{BASE}{path}{sep}api_key={key}", headers=UA)
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            last = e
        if i + 1 < tries:
            time.sleep(3)
    raise last


def jc_utc_dates():
    """竞彩全部场次（北京时间）覆盖到的 UTC 日期集合。"""
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    year = int(str(mj.get("salesDate") or "2026")[:4])
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    cst = timezone(timedelta(hours=8))
    dates = set()
    for g in groups:
        ko = str(g.get("kickoff") or "")
        try:
            dt = datetime.strptime(f"{year}-{ko}", "%Y-%m-%d %H:%M").replace(tzinfo=cst)
        except ValueError:
            continue
        dates.add(dt.astimezone(timezone.utc).date())
    return sorted(dates)


def main():
    key = (os.environ.get("SPORTRADAR_API_KEY") or "").strip()
    if not key:
        print("[SKIP] SPORTRADAR_API_KEY not set; skipping Sportradar cross-check.")
        return
    remote = []  # [{keys:{(kh,ka)}, homeEn, awayEn, league, matchId, status, kickoffUtc}]

    def ingest(payload):
        for item in (payload or {}).get("schedules") or []:
            ev = item.get("sport_event") or {}
            ctx = ev.get("sport_event_context") or {}
            comp = ctx.get("competition") or {}
            league = comp.get("name") or ""
            if any(b in league.lower() for b in BAD_COMP):
                continue
            home = away = None
            for c in ev.get("competitors") or []:
                if c.get("qualifier") == "home":
                    home = c.get("name") or ""
                elif c.get("qualifier") == "away":
                    away = c.get("name") or ""
            if not home or not away:
                continue
            hl, al = home.lower(), away.lower()
            if any(b in hl for b in BAD_TEAM) or any(b in al for b in BAD_TEAM):
                continue
            keys = {(kh, ka) for kh in key_variants(home) for ka in key_variants(away)}
            try:
                ko = datetime.fromisoformat(ev.get("start_time")).astimezone(
                    timezone.utc).strftime("%Y-%m-%d %H:%M")
            except Exception:  # noqa: BLE001
                ko = None
            remote.append({
                "keys": keys, "homeEn": home, "awayEn": away, "league": league,
                "matchId": ev.get("id"),
                "status": (item.get("sport_event_status") or {}).get("status"),
                "kickoffUtc": ko,
            })

    calls = 0
    for d in jc_utc_dates():
        if calls:
            time.sleep(1.2)  # QPS 1 纪律
        try:
            ingest(get(f"/schedules/{d.isoformat()}/schedules.json", key))
            calls += 1
        except Exception as e:  # noqa: BLE001
            print(f"[WARN] sportradar schedules {d} -> {e}", file=sys.stderr)
    if not remote:
        print("[WARN] sportradar: no remote events ingested; cache not written.", file=sys.stderr)
        return

    pairs = jc_pairs()
    matched, mismatches = [], []
    for (h, a), (cnh, cna) in sorted(pairs.items(), key=lambda kv: kv[1]):
        h2, a2 = norm2(h), norm2(a)
        found = None
        for ent in remote:
            if any((h2 in kh or kh in h2) and (a2 in ka or ka in a2) for kh, ka in ent["keys"]):
                found = ent
                break
        if found:
            matched.append({
                "home": cnh, "away": cna,
                "homeEn": found["homeEn"], "awayEn": found["awayEn"],
                "league": found["league"], "matchId": found["matchId"],
                "status": found["status"], "kickoffUtc": found["kickoffUtc"],
            })
        else:
            mismatches.append({"home": cnh, "away": cna})
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "Sportradar",
        "checked": len(pairs), "matched": len(matched),
        "matches": matched,
        "mismatches": mismatches[:20],
    }
    p = ROOT / "sportradar_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(matched)} (api calls: {calls}).")


if __name__ == "__main__":
    main()
