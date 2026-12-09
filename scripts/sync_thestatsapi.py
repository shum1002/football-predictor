#!/usr/bin/env python3
"""
TheStatsAPI Starter 试用（2026-12-09 至 2026-12-16，试用期总共仅 200 次请求、
限速为正式档 10%）交叉核对接入。试用期内只做一次性收割+评估，不挂自动 cron；
前端仅在竞彩页交叉核对行展示命中计数。

实测契约（2026-12-09 验证，api.thestatsapi.com）：
- 基址 https://api.thestatsapi.com/api ，鉴权头 Authorization: Bearer <key>（大小写敏感）
- GET /football/competitions?page=N&per_page=100  共 231 个联赛（per_page 上限 100，
  需 3 页）；条目含 name/country 及 odds_available/live_odds_available/xg_available 标志
- GET /football/matches?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD&per_page=100
  按 UTC 日期取赛程（参数名是 date_from/date_to，无 date 参数）；条目含
  home_team/away_team{name}、utc_date、status、competition_id（需用 competitions 映射回联赛名）、
  odds_available（标志位，样本为 true）、xg_available（样本为 false，xg_quality="none"）；
  赔率/xG 的具体数值不在赛程列表内（需独立端点，试用期未探以省调用）
凭证通过环境变量 THESTATSAPI_API_KEY 注入，未配置时自动跳过不报错。
省调用纪律：单次运行硬顶 8 次（3 页联赛 + 竞彩覆盖的 UTC 日期逐日，通常共 5 次）；
请求间隔 1 秒（试用限速）。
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

BASE = "https://api.thestatsapi.com/api"
MAX_CALLS = 8  # 单次运行硬顶（试用总盘 200 次）
# 青年/女足/预备队赛事会与一线队同名撞车（如 Liverpool U19），配对前剔除
BAD_COMP = ("youth", "women", "u17", "u19", "u20", "u21", "u23", "junioren", "reserve", "amateur")
BAD_TEAM = ("u19", "u20", "u21", "u23", "(w)", "women", "youth", "reserve")

CALLS = 0


# ł/đ/æ 等字母在 Unicode 里无规范分解，NFD 去不掉变音符号，需手工转写
# （实测坑：Jagiellonia Białystok 的 ł 导致与站内词典 "Bialystok" 配不上）
_TRANSLIT = str.maketrans({"ł": "l", "đ": "d", "æ": "ae", "œ": "oe", "ß": "ss",
                           "þ": "th", "ð": "d", "ı": "i"})


def norm2(s):
    """在站内 norm 基础上统一 ø→o 与 saint/st 缩写差异（与 sync_sportradar 同口径）。"""
    return norm(s).replace("ø", "o").replace("saint", "st").translate(_TRANSLIT)


FILLER = {"de", "rc", "the", "van", "von", "der", "di", "le", "af"}


def drop_fillers(name):
    return " ".join(t for t in str(name).split() if t.lower().strip(".,") not in FILLER)


def key_variants(name):
    ks = set()
    for form in (name, drop_fillers(name)):
        k = norm2(form)
        ks.add(k)
        ks.add(k.replace("oe", "o"))
    return ks


def get(path, key):
    global CALLS
    if CALLS >= MAX_CALLS:
        raise RuntimeError(f"call cap {MAX_CALLS} reached, aborting: {path}")
    if CALLS:
        time.sleep(1.0)  # 试用限速（正式档 10%）纪律
    CALLS += 1
    req = urllib.request.Request(
        f"{BASE}{path}",
        headers={"Authorization": f"Bearer {key}", "Accept": "application/json",
                 "User-Agent": "football-predictor-sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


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
    key = (os.environ.get("THESTATSAPI_API_KEY") or "").strip()
    if not key:
        print("[SKIP] THESTATSAPI_API_KEY not set; skipping TheStatsAPI cross-check.")
        return

    # 1) 联赛目录（competition_id -> name），分页拉全
    comp_names = {}
    page = 1
    while True:
        try:
            payload = get(f"/football/competitions?page={page}&per_page=100", key)
        except Exception as e:  # noqa: BLE001
            print(f"[WARN] thestatsapi competitions p{page} -> {e}", file=sys.stderr)
            break
        for c in payload.get("data") or []:
            if c.get("id"):
                comp_names[c["id"]] = c.get("name") or ""
        total_pages = ((payload.get("meta") or {}).get("total_pages")) or page
        if page >= total_pages:
            break
        page += 1
    print(f"competitions loaded: {len(comp_names)} (calls: {CALLS})")

    # 2) 今明两日（竞彩覆盖的 UTC 日期）赛程
    remote = []

    def ingest(payload):
        for it in (payload or {}).get("data") or []:
            league = comp_names.get(it.get("competition_id"), "")
            if any(b in league.lower() for b in BAD_COMP):
                continue
            home = ((it.get("home_team") or {}).get("name")) or ""
            away = ((it.get("away_team") or {}).get("name")) or ""
            if not home or not away:
                continue
            hl, al = home.lower(), away.lower()
            if any(b in hl for b in BAD_TEAM) or any(b in al for b in BAD_TEAM):
                continue
            keys = {(kh, ka) for kh in key_variants(home) for ka in key_variants(away)}
            ko = None
            try:
                ko = datetime.fromisoformat(
                    str(it.get("utc_date")).replace("Z", "+00:00")
                ).astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M")
            except Exception:  # noqa: BLE001
                pass
            remote.append({
                "keys": keys, "homeEn": home, "awayEn": away, "league": league,
                "matchId": it.get("id"), "status": it.get("status"), "kickoffUtc": ko,
            })

    for d in jc_utc_dates():
        try:
            payload = get(f"/football/matches?date_from={d.isoformat()}&date_to={d.isoformat()}&per_page=100", key)
            total = ((payload.get("meta") or {}).get("total")) or 0
            if total > 100:
                print(f"[WARN] {d}: {total} matches > per_page 100, only first page ingested (省调用不翻页)", file=sys.stderr)
            ingest(payload)
        except Exception as e:  # noqa: BLE001
            print(f"[WARN] thestatsapi matches {d} -> {e}", file=sys.stderr)
    if not remote:
        print("[WARN] thestatsapi: no remote events ingested; cache not written.", file=sys.stderr)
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
        "source": "TheStatsAPI",
        "checked": len(pairs), "matched": len(matched),
        "matches": matched,
        "mismatches": mismatches[:20],
    }
    p = ROOT / "thestatsapi_cache.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {p}: checked {len(pairs)}, matched {len(matched)} (api calls: {CALLS}/{MAX_CALLS}).")


if __name__ == "__main__":
    main()
