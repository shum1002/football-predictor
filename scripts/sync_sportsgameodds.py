#!/usr/bin/env python3
"""
用 SportsGameOdds（免费 Amateur：2,500 objects/月、10 次/分钟）对 matches.json 的竞彩赛程
做赔率交叉核对，结果写 sgo_cache.json。
已核实契约（2026-12-09 实测）：基址 https://api.sportsgameodds.com/v2 ，鉴权为查询参数
apiKey；GET /account/usage/ 查用量（per-month current-entities / 2500）；
GET /leagues/ 实测该档足球仅 2 个联赛：UEFA_CHAMPIONS_LEAGUE、MLS（账号启用联赛共 8 个，
其余为 NBA/MLB/NCAAB/NCAAF/NFL/NHL）。
GET /events/?leagueID=&oddsAvailable=true&oddIDs= 只取 3 路胜平负
（points-home-reg-ml3way-home / points-all-reg-ml3way-draw / points-away-reg-ml3way-away），
每场约 8-9 家书商 byBookmaker 美式赔率，取中位数→去水共识概率。
对象预算纪律：单次运行 events 总量 ≤120；运行前读 usage，月用量 >2,000 即停拉。
凭证通过环境变量 SGO_API_KEY 注入，未配置时自动跳过不报错。
"""
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASE = "https://api.sportsgameodds.com/v2"
LEAGUES = ["UEFA_CHAMPIONS_LEAGUE", "MLS"]
ODD_IDS = ["points-home-reg-ml3way-home",
           "points-all-reg-ml3way-draw",
           "points-away-reg-ml3way-away"]
MAX_EVENTS = 120
USAGE_STOP = 2000


_LATIN_MAP = {"ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d",
              "ł": "l", "ð": "d", "þ": "th", "ı": "i"}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.lower()
    s = "".join(_LATIN_MAP.get(c, c) for c in s)
    s = re.sub(r"\b(fc|cf|sc|ac|as|sv|afc|united|city|club|calcio|04|05|1899|1907)\b", " ", s)
    return "".join(ch for ch in s if ch.isalnum())


def api_get(path, key, params=None, timeout=30):
    q = {"apiKey": key}
    if params:
        q.update(params)
    url = f"{API_BASE}{path}?{urllib.parse.urlencode(q)}"
    req = urllib.request.Request(url, headers={
        "Accept-Encoding": "gzip", "User-Agent": "football-predictor-sync/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            import gzip
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def month_entities(key):
    d = api_get("/account/usage/", key)
    pm = ((d.get("data") or {}).get("rateLimits") or {}).get("per-month") or {}
    return int(pm.get("current-entities") or 0)


def american_to_decimal(s):
    try:
        v = float(str(s).replace("+", ""))
    except (TypeError, ValueError):
        return None
    if v > 0:
        return 1.0 + v / 100.0
    if v < 0:
        return 1.0 + 100.0 / abs(v)
    return None


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    if not n:
        return None
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2.0


def consensus_probs(event):
    odds = event.get("odds") or {}
    decs = []
    books = 0
    for oid in ODD_IDS:
        o = odds.get(oid) or {}
        vals, nb = [], 0
        for bk in (o.get("byBookmaker") or {}).values():
            if bk.get("available"):
                d = american_to_decimal(bk.get("odds"))
                if d:
                    vals.append(d)
                    nb += 1
        if not vals:
            d = american_to_decimal(o.get("bookOdds"))
            if d:
                vals.append(d)
        m = median(vals)
        if m is None:
            return None, 0
        decs.append(m)
        books = max(books, nb)
    inv = [1.0 / d for d in decs]
    tot = sum(inv)
    if tot <= 0:
        return None, 0
    return [round(x / tot, 4) for x in inv], books


def jc_pairs():
    mj = json.loads((ROOT / "matches.json").read_text(encoding="utf-8"))
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    cn2en = {}
    for cn, en in re.findall(r'"([\u4e00-\u9fa5][^"]*)":\s*"([A-Za-z][^"]*)"', html):
        cn2en.setdefault(cn, en)
    for en, cn in re.findall(r'"([A-Za-z][^"]*)":\s*"([\u4e00-\u9fa5][^"]*)"', html):
        cn2en.setdefault(cn, en)

    def resolve(cn):
        if cn in cn2en:
            return cn2en[cn]
        m = re.match(r"^[A-Za-z][A-Za-z .]*?(?=[\u4e00-\u9fa5])", cn or "")
        if m:
            rest = cn[m.end():]
            if rest in cn2en:
                return cn2en[rest]
        return cn

    pairs = {}
    groups = list(mj.get("matches") or [])
    for day in mj.get("upcomingDays") or []:
        groups += list(day.get("matches") or [])
    for g in groups:
        h, a = g.get("home"), g.get("away")
        if h and a:
            pairs[(norm(resolve(h)), norm(resolve(a)))] = (h, a)
    return pairs


def pair_hit(pairs, nh, na):
    return any((nh in h or h in nh) and (na in a or a in na) for h, a in pairs)


def main():
    key = (os.environ.get("SGO_API_KEY") or "").strip()
    if not key:
        print("[SKIP] SGO_API_KEY not set; skipping SportsGameOdds cross-check.")
        return
    try:
        used0 = month_entities(key)
    except Exception as e:
        print(f"[WARN] usage -> {e}", file=sys.stderr)
        return
    print(f"[INFO] usage baseline: {used0}/2500 entities this month")
    if used0 > USAGE_STOP:
        print(f"[STOP] monthly usage {used0} > {USAGE_STOP}; not fetching.")
        return
    now = datetime.now(timezone.utc)
    params_base = {
        "oddsAvailable": "true",
        "oddIDs": ",".join(ODD_IDS),
        "startsAfter": (now - timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "startsBefore": (now + timedelta(days=4)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "limit": "50",
    }
    events = []
    for lg in LEAGUES:
        if len(events) >= MAX_EVENTS:
            break
        cursor = None
        while len(events) < MAX_EVENTS:
            p = dict(params_base, leagueID=lg)
            if cursor:
                p["cursor"] = cursor
            try:
                d = api_get("/events/", key, p)
            except urllib.error.HTTPError as e:
                print(f"[WARN] events {lg} -> HTTP {e.code}", file=sys.stderr)
                break
            except Exception as e:
                print(f"[WARN] events {lg} -> {e}", file=sys.stderr)
                break
            batch = d.get("data") or []
            events.extend(batch[:MAX_EVENTS - len(events)])
            cursor = d.get("nextCursor")
            if not batch or not cursor:
                break
            time.sleep(7)  # 10 次/分钟限速护栏
    pairs = jc_pairs()
    matches, matched = [], 0
    for e in events:
        t = e.get("teams") or {}
        h = ((t.get("home") or {}).get("names") or {}).get("long") or ""
        a = ((t.get("away") or {}).get("names") or {}).get("long") or ""
        probs, _books = consensus_probs(e)
        if not h or not a or probs is None:
            continue
        matches.append({"home": h, "away": a, "league": e.get("leagueID") or "",
                        "probs": probs})
        if pair_hit(pairs, norm(h), norm(a)):
            matched += 1
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "SportsGameOdds",
        "checked": len(pairs), "matched": matched,
        "matches": matches,
    }
    out_path = ROOT / "sgo_cache.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_path}: events {len(events)}, with-probs {len(matches)}, "
          f"checked {len(pairs)}, matched {matched}.")
    try:
        used1 = month_entities(key)
        print(f"[INFO] usage after run: {used1}/2500 (this run +{used1 - used0})")
    except Exception:
        pass


if __name__ == "__main__":
    main()
