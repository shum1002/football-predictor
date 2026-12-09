#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync_jingcai.py — 竞彩足球数据同步（GitHub Actions 版，纯 Python 标准库，零依赖）

数据来源：500 彩票网（服务端渲染 HTML，GBK 编码，普通 HTTP 请求即可）
  - 主赛程页  https://trade.500.com/jczq/            胜平负(nspf)/让球胜平负(spf) + 场次元信息
  - 比分页    https://trade.500.com/jczq/?playid=271&g=2   比分(bf)
  - 进球数页  https://trade.500.com/jczq/?playid=270&g=2   总进球(jqs)
  - 半全场页  https://trade.500.com/jczq/?playid=272&g=2   半全场(bqc)
  - 北京单场  https://trade.500.com/bjdc/            北单在售场次

行为约定（与现有 matches.json schema 完全一致）：
  - 读取当前目录（或 argv[1] 指定路径）的 matches.json 作为旧值兜底，写出新 matches.json。
  - 所有在售销售日：最早一日为顶层 matches，其余按日期升序进 upcomingDays。
    在售判定 = 主赛程页中 data-isend="0" 的行；销售日 = 行的 data-processdate。
  - 页面上某场某玩法没有赔率按钮（未开售）→ spf 写 [null,null,null]、score/tg/htft 写 {}，绝不编造。
  - 某个玩法页整体抓取失败 → 该玩法逐场沿用旧文件同场次的值（按 salesDate+code 匹配），不清空。
  - 北京单场抓不到 → 保留旧 beidan；赛果 results 无可靠纯 HTTP 来源
    （zx.500.com 开奖页有 JS 机器人挑战，标准库无法通过）→ 始终保留旧 results，绝不清空。
  - 主赛程页抓取失败或解析不到任何在售场次 → 以非零码退出且不写文件，
    保证 workflow 不会提交降级数据（旧数据原样保留在仓库里）。
  - F23（2026-12-09）：销售日切换后未开赛场次结转——500 主赛程页只列当前销售日，
    上一销售日尚未开赛的场次（如周三 01:45 场在 22:00 即下架）会被整批丢掉。
    旧文件里开赛时间仍在未来的场次结转到原销售日分组保留（赔率沿用旧值，
    源站已不再列出、无法刷新），直至开赛时间已过才自然下架。
  - 与旧文件相比（忽略 updatedAt）无变化 → 不改写文件（保留旧 updatedAt），
    workflow 的 git diff 为空、不会产生无意义提交。
  - updatedAt 使用北京时间（UTC+8）。

用法：python3 sync_jingcai.py [matches.json 路径]   默认 ./matches.json
"""

import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BJ = timezone(timedelta(hours=8))
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")

URL_MAIN = "https://trade.500.com/jczq/"
URL_SCORE = "https://trade.500.com/jczq/?playid=271&g=2"
URL_GOALS = "https://trade.500.com/jczq/?playid=270&g=2"
URL_HTFT = "https://trade.500.com/jczq/?playid=272&g=2"
URL_BEIDAN = "https://trade.500.com/bjdc/"

WEEK_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
BQC_MAP = {"3": "胜", "1": "平", "0": "负"}
BF_OTHER = {"胜其它": "胜其他", "平其它": "平其他", "负其它": "负其他"}


def fetch(url, timeout=30):
    """抓取页面并按 GBK 解码；失败抛异常。重试 1 次。"""
    last = None
    for _ in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
            return raw.decode("gbk", errors="replace")
        except Exception as e:  # noqa: BLE001
            last = e
    raise last


def _attr(tag, name):
    m = re.search(r'%s="([^"]*)"' % re.escape(name), tag)
    return m.group(1) if m else ""


def _sp(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def split_rows(html):
    """按 <tr class="bet-tb-tr 切分比赛行块；每块含该行及其后的展开行（比分赔率等）。"""
    parts = re.split(r'(?=<tr class="bet-tb-tr)', html)
    return [p for p in parts if 'data-fixtureid="' in p.split(">", 1)[0] or 'data-fixtureid="' in p[:600]]


def parse_main(html):
    """解析主赛程页 → {fixtureid: match dict}（仅在售场次），以及 spf/rqspf。"""
    matches = {}
    for chunk in split_rows(html):
        tag_end = chunk.find(">")
        tag = chunk[:tag_end]
        if _attr(tag, "data-isend") != "0":
            continue  # 已结束/隐藏场次不在售
        fid = _attr(tag, "data-fixtureid")
        if not fid:
            continue
        ranks = re.findall(r"\[(\d+)\]", chunk)
        # 队名用球队链接的 title（全名，与旧数据口径一致，如"拜仁慕尼黑"）；
        # data-homesxname 是简称（"拜仁"），仅作兜底
        team_titles = re.findall(
            r'<a href="https://liansai\.500\.com/team/\d+/"[^>]*title="([^"]+)"', chunk)
        endm = re.search(r'<td class="td td-endtime" title="([^"]*)"', chunk)
        deadline = ""
        if endm:
            tm = re.search(r"(\d{2}:\d{2})", endm.group(1))
            if tm:
                deadline = tm.group(1) + "截止"
        btns = {}
        for typ, val, sp in re.findall(
                r'data-type="(nspf|spf)" data-value="([^"]+)" data-sp="([^"]*)"', chunk):
            btns.setdefault(typ, {})[val] = _sp(sp)

        def trio(typ):
            d = btns.get(typ, {})
            return [d.get("3"), d.get("1"), d.get("0")]

        try:
            rq = int(_attr(tag, "data-rangqiu"))
        except ValueError:
            rq = 0
        mdate = _attr(tag, "data-matchdate")   # 2026-12-09
        mtime = _attr(tag, "data-matchtime")    # 01:45
        matches[fid] = {
            "_sales": _attr(tag, "data-processdate"),
            "code": _attr(tag, "data-matchnum"),
            "league": _attr(tag, "data-simpleleague"),
            "home": team_titles[0] if len(team_titles) > 0 else _attr(tag, "data-homesxname"),
            "away": team_titles[1] if len(team_titles) > 1 else _attr(tag, "data-awaysxname"),
            "hr": int(ranks[0]) if len(ranks) > 0 else None,
            "ar": int(ranks[1]) if len(ranks) > 1 else None,
            "kickoff": (mdate[5:] + " " + mtime) if mdate and mtime else "",
            "deadline": deadline,
            "spf": trio("nspf"),
            "rq": rq,
            "rqspf": trio("spf"),
            "score": {},
            "tg": {},
            "htft": {},
        }
    return matches


def parse_play_page(html, data_type):
    """解析单个玩法页 → {fixtureid: {value: sp}}。"""
    out = {}
    for chunk in split_rows(html):
        tag = chunk[:chunk.find(">")]
        if _attr(tag, "data-isend") != "0":
            continue
        fid = _attr(tag, "data-fixtureid")
        if not fid:
            continue
        d = {}
        for val, sp in re.findall(
                r'data-type="%s" data-value="([^"]+)" data-sp="([^"]*)"' % data_type, chunk):
            v = _sp(sp)
            if v is not None:
                d[val] = v
        out[fid] = d
    return out


def conv_score(d):
    return {BF_OTHER.get(k, k): v for k, v in d.items()}


def conv_tg(d):
    out = {}
    for k, v in d.items():
        out["7+" if k == "7" else k] = v
    return out


def conv_htft(d):
    out = {}
    for k, v in d.items():
        a, _, b = k.partition("-")
        if a in BQC_MAP and b in BQC_MAP:
            out[BQC_MAP[a] + BQC_MAP[b]] = v
    return out


def parse_beidan(html):
    """解析北京单场页 → [{code, home, away}]（仅在售 disabled='no'）。
    队名优先用页面可见的简称（链接文本，与旧数据口径一致），缺失时用 value 属性全名。"""
    rows = []
    for m in re.finditer(r'<tr class="vs_lines(?: even)?"[^>]*value="\{([^}]*)\}"[^>]*>(.*?)(?=<tr class="vs_lines(?: even)?"|\Z)',
                         html, re.S):
        kv = dict(re.findall(r"(\w+):'([^']*)'", m.group(1)))
        if kv.get("disabled") != "no":
            continue
        body = m.group(2)
        names = re.findall(r'<a href="https://liansai\.500\.com/team/\d+/"[^>]*>([^<]+)</a>', body)
        home = names[0].strip() if len(names) > 0 else kv.get("homeTeam", "")
        away = names[1].strip() if len(names) > 1 else kv.get("guestTeam", "")
        code = kv.get("index", "")
        if code and home and away:
            rows.append({"code": code, "home": home, "away": away})
    rows.sort(key=lambda r: int(r["code"]) if r["code"].isdigit() else 0)
    return rows


def _kickoff_dt(kickoff, sales_date):
    """kickoff 形如 '12-10 01:45' → 北京时间 datetime；缺失/非法返回 None。
    跨年：开赛月份 < 销售月份时年份 +1（如销售日 12-31、开赛 01-01）。"""
    mt = re.match(r"(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})", kickoff or "")
    if not mt:
        return None
    try:
        sy, sm, _sd = (int(x) for x in str(sales_date).split("-"))
    except (ValueError, TypeError):
        return None
    mo, dy, hh, mm = (int(x) for x in mt.groups())
    yr = sy + (1 if mo < sm else 0)
    try:
        return datetime(yr, mo, dy, hh, mm, tzinfo=BJ)
    except ValueError:
        return None


def old_index(old):
    """旧文件按 (salesDate, code) 索引，供玩法页抓取失败时逐场兜底。"""
    idx = {}
    if not old:
        return idx
    days = [(old.get("salesDate"), old.get("matches", []))]
    days += [(d.get("salesDate"), d.get("matches", [])) for d in old.get("upcomingDays", [])]
    for sd, ms in days:
        for m in ms:
            idx[(sd, m.get("code"))] = m
    return idx


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("matches.json")
    old = None
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            old = None
    fallback = old_index(old)

    # 1) 主赛程（失败即退出，不写文件）
    try:
        matches = parse_main(fetch(URL_MAIN))
    except Exception as e:  # noqa: BLE001
        print(f"[fatal] 主赛程页抓取失败: {e}", file=sys.stderr)
        return 1
    if not matches:
        print("[fatal] 主赛程页未解析到在售场次，退出不写文件", file=sys.stderr)
        return 1

    # 2) 三个玩法页（单个失败 → 该玩法逐场用旧值兜底）
    plays = {}
    for key, url, typ, conv in (
            ("score", URL_SCORE, "bf", conv_score),
            ("tg", URL_GOALS, "jqs", conv_tg),
            ("htft", URL_HTFT, "bqc", conv_htft)):
        try:
            plays[key] = (parse_play_page(fetch(url), typ), conv)
        except Exception as e:  # noqa: BLE001
            print(f"[warn] 玩法页 {key} 抓取失败，改用旧值兜底: {e}", file=sys.stderr)
            plays[key] = (None, conv)

    for fid, m in matches.items():
        for key, (table, conv) in plays.items():
            if table is not None:
                m[key] = conv(table.get(fid, {}))
            else:
                old_m = fallback.get((m["_sales"], m["code"]), {})
                m[key] = old_m.get(key, {})

    # 3) 按销售日分组
    by_day = {}
    for m in matches.values():
        by_day.setdefault(m.pop("_sales"), []).append(m)
    days_sorted = sorted(by_day.keys())
    for sd in days_sorted:
        by_day[sd].sort(key=lambda x: (re.sub(r"\D", "", x["code"]).zfill(4), x["code"]))

    # F23：销售日切换后未开赛场次结转（见文件头行为约定）
    if old:
        now_bj = datetime.now(BJ)
        old_days = [(old.get("salesDate"), old.get("matches", []))]
        old_days += [(d.get("salesDate"), d.get("matches", [])) for d in old.get("upcomingDays", [])]
        fresh_keys = {(sd, m.get("code")) for sd, ms in by_day.items() for m in ms}
        carried = 0
        for sd, ms in old_days:
            if not sd:
                continue
            for m in ms:
                if (sd, m.get("code")) in fresh_keys:
                    continue
                ko = _kickoff_dt(m.get("kickoff", ""), sd)
                if ko is None or ko <= now_bj:
                    continue
                by_day.setdefault(sd, []).append(m)
                carried += 1
        if carried:
            print(f"[carry] 结转未开赛旧场次 {carried} 场", file=sys.stderr)
            for sd in by_day:
                by_day[sd].sort(key=lambda x: (re.sub(r"\D", "", x["code"]).zfill(4), x["code"]))
            days_sorted = sorted(by_day.keys())

    # 源站联赛名纠错（2026-12-09 实测：500彩票网把洲际杯标为笼统“杯赛”，
    # ESPN fifa.intercontinental_cup（下划线）记分板已核实帕尔梅拉斯vs托卢卡；仅当源站写“杯赛”时才纠正）
    LEAGUE_FIX = {("帕尔梅拉斯", "托卢卡"): "洲际杯"}
    for _day in by_day.values():
        for _m in _day:
            _fix = LEAGUE_FIX.get((_m.get("home"), _m.get("away")))
            if _fix and _m.get("league") == "杯赛":
                _m["league"] = _fix

    def day_label(sd):
        dt = datetime.strptime(sd, "%Y-%m-%d")
        return f"{sd} {WEEK_CN[dt.weekday()]}"

    top_sd = days_sorted[0]
    new = {
        "dateLabel": day_label(top_sd),
        "salesDate": top_sd,
        "updatedAt": datetime.now(BJ).strftime("%Y-%m-%d %H:%M"),
        "source": "500彩票网",
        "matches": by_day[top_sd],
        "upcomingDays": [
            {"salesDate": sd, "dateLabel": day_label(sd), "matches": by_day[sd]}
            for sd in days_sorted[1:]
        ],
        # 4) 赛果：无可靠纯 HTTP 来源（开奖页有 JS 机器人挑战），保留旧值
        "results": old.get("results", []) if old else [],
        # 5) 北京单场：抓不到保留旧值
        "beidan": (old.get("beidan", []) if old else []),
    }
    try:
        bd = parse_beidan(fetch(URL_BEIDAN))
        if bd:
            new["beidan"] = bd
        else:
            print("[warn] 北京单场未解析到在售场次，保留旧 beidan", file=sys.stderr)
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 北京单场页抓取失败，保留旧 beidan: {e}", file=sys.stderr)

    # 6) 无变化（忽略 updatedAt）→ 不改写文件
    if old:
        a = dict(old); b = dict(new)
        a.pop("updatedAt", None); b.pop("updatedAt", None)
        if a == b:
            print("no change")
            return 0

    path.write_text(json.dumps(new, ensure_ascii=False, sort_keys=True, indent=1),
                    encoding="utf-8")
    total = sum(len(v) for v in by_day.values())
    print(f"updated: salesDate={top_sd} days={len(days_sorted)} matches={total} "
          f"beidan={len(new['beidan'])} results={len(new['results'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
