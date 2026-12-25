#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync_jingcai.py — 竞彩足球数据同步（GitHub Actions 版，纯 Python 标准库，零依赖）

数据来源：500 彩票网（主源，服务端渲染 HTML，GBK 编码，普通 HTTP 请求即可）
  - 主赛程页  https://trade.500.com/jczq/            胜平负(nspf)/让球胜平负(spf) + 场次元信息
  - 比分页    https://trade.500.com/jczq/?playid=271&g=2   比分(bf)
  - 进球数页  https://trade.500.com/jczq/?playid=270&g=2   总进球(jqs)
  - 半全场页  https://trade.500.com/jczq/?playid=272&g=2   半全场(bqc)
  - 北京单场  https://trade.500.com/bjdc/            北单在售场次
备用源：足彩网 cp.zgzcw.com（2026-12-12 大风批准接入，UTF-8 服务端直出）
  - 500 主赛程页抓取失败或解析不到在售场次时自动切换，500 正常时不多抓。
  - lotteryId=22（302→混投页 jchtplayvsForJsp?lotteryId=47）胜平负/让球胜平负
  - lotteryId=23 比分、24 总进球、25 半全场；北京单场 bdplayvsforJsp?lotteryId=200
  - 足彩网队名/联赛名多为简称，经 ZG_TEAM_MAP/ZG_LEAGUE_MAP 对齐到 500 口径；
    北单队名优先沿用旧文件同 code 的名字（保前端「单」标匹配口径）。
  - 足彩网数据写入前做完整性校验（见 validate_zg），不过关宁可不写。
  - 测试开关：环境变量 JINGCAI_FORCE_ZGZCW=1 强制走足彩网（模拟 500 挂）。

行为约定（与现有 matches.json schema 完全一致）：
  - 读取当前目录（或 argv[1] 指定路径）的 matches.json 作为旧值兜底，写出新 matches.json。
  - 所有在售销售日：最早一日为顶层 matches，其余按日期升序进 upcomingDays。
    在售判定 = 主赛程页中 data-isend="0" 的行；销售日 = 行的 data-processdate。
  - 页面上某场某玩法没有赔率按钮（未开售）→ spf 写 [null,null,null]、score/tg/htft 写 {}，绝不编造。
  - 某个玩法页整体抓取失败 → 该玩法逐场沿用旧文件同场次的值（按 salesDate+code 匹配），不清空。
  - 北京单场抓不到 → 保留旧 beidan；赛果 results 无可靠纯 HTTP 来源
    （zx.500.com 开奖页有 JS 机器人挑战，标准库无法通过）→ 始终保留旧 results，绝不清空。
  - 500 主赛程页抓取失败或解析不到任何在售场次 → 自动切足彩网备用源；
    两源都失败/足彩网校验不过 → 以非零码退出且不写文件，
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
import os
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
URL_BEIDAN_SCORE = "https://trade.500.com/bjdc/project_fq_bf.php"   # 北单比分参考SP
URL_BEIDAN_HTFT = "https://trade.500.com/bjdc/project_fq_bq.php"    # 北单半全场参考SP
URL_BEIDAN_GOALS = "https://trade.500.com/bjdc/project_fq_jq.php"   # 北单总进球参考SP

ZG_BASE = "https://cp.zgzcw.com/lottery/jcplayvsForJsp.action?lotteryId=%d"
ZG_URL_MAIN = ZG_BASE % 22    # 302 重定向到混投页（胜平负 playid 49 / 让球 22）
ZG_URL_SCORE = ZG_BASE % 23
ZG_URL_GOALS = ZG_BASE % 24
ZG_URL_HTFT = ZG_BASE % 25
ZG_URL_BEIDAN = "https://cp.zgzcw.com/lottery/bdplayvsforJsp.action?lotteryId=200"

# 足彩网简称 → 500 口径全名（2026-12-12 两源同场次逐场比对得出，持续补充）
ZG_TEAM_MAP = {
    "神户胜利": "神户胜利船", "中央海岸": "中央海岸水手", "布里斯班": "布里斯班狮吼",
    "墨胜利": "墨尔本胜利", "纽喷气机": "纽卡斯尔喷气机", "西布罗姆": "西布罗姆维奇",
    "埃弗斯堡": "埃尔沃斯堡", "伊维奇": "伊普斯维奇", "纽卡斯尔": "纽卡斯尔联",
    "布伦特": "布伦特福德", "巴黎圣曼": "巴黎圣日尔曼", "帕梅拉斯": "帕尔梅拉斯",
    "马摩洛迪": "马姆洛迪日落", "曼城": "曼彻斯特城", "门兴": "门兴格拉德巴赫",
    "里斯本": "里斯本竞技", "新英格兰": "新英格兰革命", "夏洛特": "夏洛特FC",
    "新泻天鹅": "新潟天鹅", "西悉尼": "西悉尼漫步者", "惠灵顿": "惠灵顿凤凰",
    "马竞": "马德里竞技", "诺丁汉": "诺丁汉森林", "拉科": "拉科鲁尼亚",
    "毕尔巴鄂": "毕尔巴鄂竞技", "卡沙比亚": "卡萨皮亚", "葡国民": "葡萄牙国民",
    "利勒斯特": "利勒斯特罗姆", "维拉": "阿斯顿维拉", "拜仁": "拜仁慕尼黑",
    "曼联": "曼彻斯特联", "热刺": "托特纳姆热刺", "塞尔塔": "维戈塞尔塔",
}
# 足彩网联赛名 → 现有口径（洲际杯比 500 的笼统「杯赛」更具体，保留不映射）
ZG_LEAGUE_MAP = {"日职联": "日职", "美职联": "美职足", "日职乙": "日乙"}
# 足彩网比分页 ht_ 隐藏域 31 个 SP 的固定顺序（2026-12-12 与 500 逐项核对一致）
ZG_SCORE_KEYS = ["1:0", "2:0", "2:1", "3:0", "3:1", "3:2", "4:0", "4:1", "4:2",
                 "5:0", "5:1", "5:2", "胜其他", "0:0", "1:1", "2:2", "3:3", "平其他",
                 "0:1", "0:2", "1:2", "0:3", "1:3", "2:3", "0:4", "1:4", "2:4",
                 "0:5", "1:5", "2:5", "负其他"]
ZG_HTFT_KEYS = ["胜胜", "胜平", "胜负", "平胜", "平平", "平负", "负胜", "负平", "负负"]

WEEK_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
BQC_MAP = {"3": "胜", "1": "平", "0": "负"}
BF_OTHER = {"胜其它": "胜其他", "平其它": "平其他", "负其它": "负其他"}


def fetch(url, timeout=30, encoding="gbk"):
    """抓取页面并按指定编码解码（500=GBK，足彩网=UTF-8）；失败抛异常。重试 1 次。"""
    last = None
    for _ in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
            return raw.decode(encoding, errors="replace")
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
            row = {"code": code, "home": home, "away": away}
            # v207：带上联赛/销售日/开赛时间/让球，供竞猜页北单板块与预测使用
            if kv.get("leagueName"):
                row["league"] = kv["leagueName"]
            if kv.get("scheduleDate"):
                row["salesDate"] = kv["scheduleDate"]
            if kv.get("endTime"):
                row["kickoff"] = kv["endTime"][5:16]
            try:
                row["rq"] = int(kv.get("rangqiuNum"))
            except (TypeError, ValueError):
                pass
            # v208：北单让球平均赔率（pjoz，非官方SP，如实标注）；SP 未开售时 sp_value=0
            avg = re.findall(r'class="sp_w35 eng pjoz">([\d.]+)</span>', body)
            if len(avg) >= 3:
                row["rqspfAvg"] = [float(x) for x in avg[:3]]
            # v209：北单让球参考SP（浮动奖金，体彩中心实时投注数据计算；未开售为0，不编造）
            spv = [float(x) for x in re.findall(r'class="sp_value[^"]*"[^>]*>\s*([\d.]+)\s*<', body)[:3]]
            if len(spv) == 3 and any(v > 0 for v in spv):
                row["rqspfSp"] = [v if v > 0 else None for v in spv]
            row["oddsSrc"] = "500北单：让球平均赔率+四玩法参考SP(浮动)"
            rows.append(row)
    rows.sort(key=lambda r: int(r["code"]) if r["code"].isdigit() else 0)
    return rows


def parse_beidan_play(html):
    """北单比分/半全场/总进球子页 → {code: {选项: 参考SP}}（仅 >0，浮动奖金参考值）。
    选项取 checkbox value（比分 1:0/胜其他、半全场 胜-胜、总进球 0..7+），与 sp_value 顺序配对。"""
    out = {}
    for m in re.finditer(r'<tr class="vs_lines(?: even)?"[^>]*value="\{([^}]*)\}"[^>]*>(.*?)(?=<tr class="vs_lines(?: even)?"|\Z)',
                         html, re.S):
        kv = dict(re.findall(r"(\w+):'([^']*)'", m.group(1)))
        if kv.get("disabled") != "no" or not kv.get("index"):
            continue
        body = m.group(2)
        labels = [v for v in re.findall(r'<input[^>]*value="([^"]*)"', body)
                  if v and not v.startswith("{")]
        sps = [float(x) for x in re.findall(r'class="sp_value[^"]*"[^>]*>\s*([\d.]+)\s*<', body)]
        d = {}
        for lab, sp in zip(labels, sps):
            if sp > 0:
                d[lab.replace("-", "")] = sp
        if d:
            out[kv["index"]] = d
    return out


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


def _zg_sections(html):
    """足彩网页面按销售日分段 → [(salesDate, body_html)]。"""
    parts = re.split(r"<strong>(\d{4}-\d{2}-\d{2})星期", html)
    return [(parts[i], parts[i + 1]) for i in range(1, len(parts), 2)]


def _zg_rows(body):
    """段内比赛行 → [(tag, chunk)]，仅 show=1 的行。"""
    out = []
    for chunk in re.split(r'(?=<tr show="1")', body):
        tag = chunk[:chunk.find(">")]
        if 'show="1"' in tag and 'mN="' in tag:
            out.append((tag, chunk))
    return out


def _zg_odds(chunk, playid):
    """行内某玩法的 SP 按钮 → {序号: sp}（id="td_<mid>_<playid>_<序号>"）。"""
    return {int(i): float(v) for p, i, v in
            re.findall(r'id="td_\d+_(\d+)_(\d+)"[^>]*>([\d.]+)<s>', chunk)
            if int(p) == playid}


def parse_zg_main(html):
    """解析足彩网混投页 → {code: match dict}（含 _sales，结构与 parse_main 一致）。
    胜平负未开售的场次 spf=[null,null,null]（足彩网口径：该玩法未开售；
    2026-12-12 实测 45 场中 29 场有胜平负、16 场仅让球，与比分玩法开售场次一致）。"""
    matches = {}
    for sales, body in _zg_sections(html):
        for tag, chunk in _zg_rows(body):
            code = _attr(tag, "mN")
            if not code:
                continue
            teams = re.findall(
                r'soccer/team/\d+/\d+" target="_blank" title="([^"]+)"', chunk)
            if len(teams) < 2:
                continue
            ranks = re.findall(r"\[([^\]]+)\]</br>", chunk)

            def rank(i):
                return int(ranks[i]) if i < len(ranks) and ranks[i].isdigit() else None

            ko = re.search(r'title="比赛时间:(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})"', chunk)
            spf_d = _zg_odds(chunk, 49)
            rq_d = _zg_odds(chunk, 22)
            try:
                rq = int(_attr(tag, "rq"))
            except ValueError:
                rq = 0
            league = _attr(tag, "m")
            matches[code] = {
                "_sales": sales,
                "code": code,
                "league": ZG_LEAGUE_MAP.get(league, league),
                "home": ZG_TEAM_MAP.get(teams[0], teams[0]),
                "away": ZG_TEAM_MAP.get(teams[1], teams[1]),
                "hr": rank(0),
                "ar": rank(1),
                "kickoff": (ko.group(1)[5:] + " " + ko.group(2)) if ko else "",
                # deadline 沿用 500 口径（开赛时间+截止）；足彩网截期时间更早，不混用
                "deadline": (ko.group(2) + "截止") if ko else "",
                "spf": [spf_d.get(i) for i in range(3)],
                "rq": rq,
                "rqspf": [rq_d.get(i) for i in range(3)],
                "score": {},
                "tg": {},
                "htft": {},
            }
    return matches


def parse_zg_score(html):
    """足彩网比分页 → {code: score dict}。仅列比分玩法开售场次，ht_ 隐藏域 31 值。"""
    out = {}
    for _sales, body in _zg_sections(html):
        for tag, chunk in _zg_rows(body):
            code = _attr(tag, "mN")
            ht = re.search(r'id="ht_\d+" value="([^"]*)"', chunk)
            if not code or not ht:
                continue
            vals = [_sp(x) for x in ht.group(1).split()]
            if len(vals) == len(ZG_SCORE_KEYS) and all(v is not None for v in vals):
                out[code] = dict(zip(ZG_SCORE_KEYS, vals))
    return out


def parse_zg_play(html, playid, keys):
    """足彩网总进球/半全场页 → {code: {key: sp}}，keys 按按钮序号排列。"""
    out = {}
    for _sales, body in _zg_sections(html):
        for tag, chunk in _zg_rows(body):
            code = _attr(tag, "mN")
            if not code:
                continue
            odds = _zg_odds(chunk, playid)
            d = {keys[i]: odds[i] for i in odds if i < len(keys)}
            if d:
                out[code] = d
    return out


def parse_zg_beidan(html, old_beidan):
    """足彩网北京单场页 → [{code, home, away}]（expire=1 为在售）。
    队名优先沿用旧文件同 code 名字（500 口径），新 code 用足彩网名经映射表对齐。"""
    old_names = {b.get("code"): b for b in (old_beidan or [])}
    rows = []
    for _sales, body in _zg_sections(html):
        for chunk in re.split(r'(?=<tr show="1")', body):
            tag = chunk[:chunk.find(">")]
            mid = re.search(r'id="tr_(\d+)"', tag)
            if not mid or _attr(tag, "expire") != "1":
                continue
            code = mid.group(1)
            teams = re.findall(r'\btn="([^"]+)"', chunk)
            if len(teams) < 2:
                continue
            old_b = old_names.get(code)
            if old_b:
                home, away = old_b.get("home", ""), old_b.get("away", "")
            else:
                home = ZG_TEAM_MAP.get(teams[0], teams[0])
                away = ZG_TEAM_MAP.get(teams[1], teams[1])
            if code and home and away:
                row = {"code": code, "home": home, "away": away,
                       "league": _attr(tag, "m") or "北单", "salesDate": _sales}
                t = _attr(tag, "t")
                if t and len(t) >= 16:
                    row["kickoff"] = t[5:16]
                try:
                    row["rq"] = int(_attr(tag, "rq"))
                except (TypeError, ValueError):
                    pass
                # v209：足彩网北单让球参考SP（td_<code>_200_<序号>）+ 欧赔均值胜平负（esp，非官方SP）
                sp = _zg_odds(chunk, 200)
                if any(sp.get(i, 0) > 0 for i in range(3)):
                    row["rqspfSp"] = [sp.get(i) if sp.get(i, 0) > 0 else None for i in range(3)]
                esp = re.search(r'class="odds_d" value="([\d.]+) ([\d.]+) ([\d.]+)"', chunk)
                if esp:
                    row["spfAvg"] = [float(esp.group(i)) for i in (1, 2, 3)]
                row["oddsSrc"] = "足彩网北单：让球参考SP(浮动)+欧赔均值"
                rows.append(row)
    rows.sort(key=lambda r: int(r["code"]) if r["code"].isdigit() else 0)
    return rows


def parse_zg_beidan_results(html):
    """足彩网北单过期行（expire=0）→ 已完赛北单 [{code,home,away,score,salesDate,source}]。
    v207 北单赛果回填通道：比分取对阵文本「主队 X:Y 客队」，拿不到不编造。"""
    rows = []
    for sales, body in _zg_sections(html):
        for chunk in re.split(r'(?=<tr show="1")', body):
            tag = chunk[:chunk.find(">")]
            if _attr(tag, "expire") != "0":
                continue
            mid = re.search(r'id="tr_(\d+)"', tag)
            teams = re.findall(r'\btn="([^"]+)"', chunk)
            if not mid or len(teams) < 2:
                continue
            txt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", chunk))
            m = re.search(re.escape(teams[0]) + r"\s+(\d+):(\d+)\s+" + re.escape(teams[1]), txt)
            if not m:
                continue
            rows.append({"code": mid.group(1),
                         "home": ZG_TEAM_MAP.get(teams[0], teams[0]),
                         "away": ZG_TEAM_MAP.get(teams[1], teams[1]),
                         "league": _attr(tag, "m") or "北单",
                         "score": f"{m.group(1)}:{m.group(2)}",
                         "salesDate": sales, "source": "足彩网北单开奖"})
    return rows


def validate_zg(matches):
    """足彩网数据完整性校验；返回错误列表（空=通过）。不过关绝不写入。"""
    errs = []
    if not matches:
        return ["足彩网未解析到任何场次"]
    codes = [m["code"] for m in matches.values()]
    if len(codes) != len(set(codes)):
        errs.append("场次编号重复")
    for m in matches.values():
        if not re.match(r"周[一二三四五六日]\d{3}$", m["code"] or ""):
            errs.append(f"编号异常 {m['code']!r}")
        if not (m["league"] and m["home"] and m["away"]):
            errs.append(f"{m['code']} 联赛/队名缺失")
        if _kickoff_dt(m["kickoff"], m["_sales"]) is None:
            errs.append(f"{m['code']} kickoff 不可解析 {m['kickoff']!r}")
        if any(v is None for v in m["rqspf"]):
            errs.append(f"{m['code']} 让球胜平负 SP 不全")
        if any(v is None for v in m["spf"]) and any(v is not None for v in m["spf"]):
            errs.append(f"{m['code']} 胜平负 SP 半缺")
        if m["score"] and len(m["score"]) != len(ZG_SCORE_KEYS):
            errs.append(f"{m['code']} 比分 SP 项数 {len(m['score'])}")
        if m["tg"] and len(m["tg"]) != 8:
            errs.append(f"{m['code']} 总进球 SP 项数 {len(m['tg'])}")
        if m["htft"] and len(m["htft"]) != len(ZG_HTFT_KEYS):
            errs.append(f"{m['code']} 半全场 SP 项数 {len(m['htft'])}")
    # 五玩法整体覆盖：总进球/半全场应覆盖全部场次，比分至少覆盖有胜平负的场次
    n = len(matches)
    for key in ("tg", "htft"):
        covered = sum(1 for m in matches.values() if m[key])
        if covered < n:
            errs.append(f"{key} 仅覆盖 {covered}/{n} 场")
    return errs


def fetch_zg(fallback):
    """足彩网全流程 → (matches dict, beidan list or None)。
    玩法页单个失败 → 该玩法逐场用旧值兜底（与 500 路径同口径）；
    主页失败/校验不过 → 抛异常，调用方退出不写文件。"""
    matches = parse_zg_main(fetch(ZG_URL_MAIN, encoding="utf-8"))
    if not matches:
        raise RuntimeError("足彩网主页未解析到在售场次")
    plays = {}
    for key, url, parser in (
            ("score", ZG_URL_SCORE, parse_zg_score),
            ("tg", ZG_URL_GOALS, lambda h: parse_zg_play(h, 24, [str(i) for i in range(7)] + ["7+"])),
            ("htft", ZG_URL_HTFT, lambda h: parse_zg_play(h, 25, ZG_HTFT_KEYS))):
        try:
            plays[key] = parser(fetch(url, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            print(f"[warn] 足彩网玩法页 {key} 抓取失败，改用旧值兜底: {e}", file=sys.stderr)
            plays[key] = None
    for code, m in matches.items():
        for key, table in plays.items():
            if table is not None:
                m[key] = table.get(code, {})
            else:
                m[key] = fallback.get((m["_sales"], code), {}).get(key, {})
    errs = validate_zg(matches)
    if errs:
        raise RuntimeError("足彩网数据校验不过: " + "; ".join(errs[:8]))
    return matches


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

    # 1) 主赛程：500 主源；抓取失败/解析不到在售场次 → 自动切足彩网备用源；
    #    两源都失败才退出不写文件（旧数据原样保留）。
    #    JINGCAI_FORCE_ZGZCW=1 为测试开关（模拟 500 挂，强制足彩网）。
    source = "500彩票网"
    matches = None
    if os.environ.get("JINGCAI_FORCE_ZGZCW") == "1":
        print("[info] JINGCAI_FORCE_ZGZCW=1，强制走足彩网备用源", file=sys.stderr)
    else:
        try:
            matches = parse_main(fetch(URL_MAIN))
            if not matches:
                print("[warn] 500 主赛程页未解析到在售场次，切足彩网备用源",
                      file=sys.stderr)
                matches = None
        except Exception as e:  # noqa: BLE001
            print(f"[warn] 500 主赛程页抓取失败（{e}），切足彩网备用源",
                  file=sys.stderr)
            matches = None
    if matches is None:
        try:
            matches = fetch_zg(fallback)
            source = "足彩网"
            print(f"[info] 已切换足彩网备用源，解析 {len(matches)} 场",
                  file=sys.stderr)
        except Exception as e:  # noqa: BLE001
            print(f"[fatal] 足彩网备用源也失败: {e}，退出不写文件", file=sys.stderr)
            return 1
    else:
        # 2) 500 三个玩法页（单个失败 → 该玩法逐场用旧值兜底）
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

    # 2.5) 与中国体彩竞彩网官方接口 (webapi.sporttery.cn) 交叉核验并对齐最新赔率
    try:
        sp_url = "https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c&clientCode=3001"
        sp_raw = fetch(sp_url, timeout=15, encoding="utf-8")
        sp_json = json.loads(sp_raw)
        sp_map = {}
        for grp in (sp_json.get("value", {}).get("matchInfoList") or []):
            for sm in (grp.get("subMatchList") or []):
                code = sm.get("matchNumStr")
                if code:
                    sp_map[code] = sm
        if sp_map:
            def _f(v):
                try:
                    return float(v) if v not in (None, "") else None
                except Exception:
                    return None
            def _sp_crs(crs):
                out = {}
                if not isinstance(crs, dict):
                    return out
                for k, v in crs.items():
                    if not k.startswith("s") or k.endswith("f"):
                        continue
                    fv = _f(v)
                    if fv is None:
                        continue
                    if k == "s1sh":
                        out["胜其他"] = fv
                    elif k == "s1sd":
                        out["平其他"] = fv
                    elif k == "s1sa":
                        out["负其他"] = fv
                    elif len(k) == 6 and k[3] == "s":
                        out[f"{int(k[1:3])}:{int(k[4:6])}"] = fv
                return out
            def _sp_ttg(ttg):
                out = {}
                if not isinstance(ttg, dict):
                    return out
                for i in range(8):
                    fv = _f(ttg.get(f"s{i}"))
                    if fv is not None:
                        out["7+" if i == 7 else str(i)] = fv
                return out
            _HAFU_KEYS = [("hh","胜胜"),("hd","胜平"),("ha","胜负"),("dh","平胜"),("dd","平平"),("da","平负"),("ah","负胜"),("ad","负平"),("aa","负负")]
            def _sp_hafu(hafu):
                out = {}
                if not isinstance(hafu, dict):
                    return out
                for sk, ck in _HAFU_KEYS:
                    fv = _f(hafu.get(sk))
                    if fv is not None:
                        out[ck] = fv
                return out
            aligned = 0
            for m in matches.values():
                sm = sp_map.get(m.get("code"))
                if not sm:
                    continue
                had = sm.get("had") or {}
                if all(_f(had.get(x)) for x in ("h", "d", "a")):
                    m["spf"] = [_f(had["h"]), _f(had["d"]), _f(had["a"])]
                hhad = sm.get("hhad") or {}
                if all(_f(hhad.get(x)) for x in ("h", "d", "a")):
                    m["rqspf"] = [_f(hhad["h"]), _f(hhad["d"]), _f(hhad["a"])]
                crs = _sp_crs(sm.get("crs"))
                if crs:
                    m["score"] = crs
                ttg = _sp_ttg(sm.get("ttg"))
                if ttg:
                    m["tg"] = ttg
                hafu = _sp_hafu(sm.get("hafu"))
                if hafu:
                    m["htft"] = hafu
                aligned += 1
            if aligned:
                print(f"[sporttery] 官方体彩接口交叉核验对齐 {aligned} 场", file=sys.stderr)
    except Exception as e:
        print(f"[warn] sporttery 官方接口核验跳过: {e}", file=sys.stderr)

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

    # 保留近 36 小时内已开赛的竞彩/北单场次索引，供进行中/已完赛卡片保留「竞」「北」标记
    now_bj = datetime.now(BJ)
    cutoff_bj = now_bj - timedelta(hours=36)
    recent_jc_map = {}
    if old:
        for item in (old.get("recentJc") or []):
            if item and item.get("home") and item.get("away"):
                recent_jc_map[(item.get("kickoff", "")[:5], item["home"], item["away"])] = item
        old_days_all = [(old.get("salesDate"), old.get("matches", []))]
        old_days_all += [(d.get("salesDate"), d.get("matches", [])) for d in old.get("upcomingDays", [])]
        for sd, ms in old_days_all:
            if not sd:
                continue
            for m in ms:
                ko = _kickoff_dt(m.get("kickoff", ""), sd)
                if ko is not None and cutoff_bj <= ko <= now_bj and m.get("home") and m.get("away"):
                    k = (m.get("kickoff", "")[:5], m["home"], m["away"])
                    recent_jc_map[k] = {
                        "code": m.get("code", ""),
                        "home": m["home"],
                        "away": m["away"],
                        "league": m.get("league", ""),
                        "kickoff": m.get("kickoff", ""),
                    }
    # 过滤掉超过 36 小时的旧 recentJc
    recent_jc = []
    yr = str(now_bj.year)
    for item in recent_jc_map.values():
        ko_str = item.get("kickoff", "")
        try:
            ko_dt = datetime.strptime(f"{yr}-{ko_str}", "%Y-%m-%d %H:%M").replace(tzinfo=BJ)
            if ko_dt > now_bj + timedelta(days=30):
                ko_dt = ko_dt.replace(year=now_bj.year - 1)
            if ko_dt >= cutoff_bj:
                recent_jc.append(item)
        except Exception:
            recent_jc.append(item)

    def day_label(sd):
        dt = datetime.strptime(sd, "%Y-%m-%d")
        return f"{sd} {WEEK_CN[dt.weekday()]}"

    top_sd = days_sorted[0]
    new = {
        "dateLabel": day_label(top_sd),
        "salesDate": top_sd,
        "updatedAt": datetime.now(BJ).strftime("%Y-%m-%d %H:%M"),
        "source": source,
        "matches": by_day[top_sd],
        "upcomingDays": [
            {"salesDate": sd, "dateLabel": day_label(sd), "matches": by_day[sd]}
            for sd in days_sorted[1:]
        ],
        # 4) 赛果：无可靠纯 HTTP 来源（开奖页有 JS 机器人挑战），保留旧值
        "results": old.get("results", []) if old else [],
        # 5) 北京单场：抓不到保留旧值
        "beidan": (old.get("beidan", []) if old else []),
        "recentJc": recent_jc,
        "recentBd": (old.get("recentBd", []) if old else []),
    }
    try:
        if source == "足彩网":
            bd = parse_zg_beidan(fetch(ZG_URL_BEIDAN, encoding="utf-8"),
                                 new["beidan"])
        else:
            bd = parse_beidan(fetch(URL_BEIDAN))
            # v209：北单比分/总进球/半全场参考SP子页（单页失败只缺该玩法，不影响在售同步）
            for key, url in (("scoreSp", URL_BEIDAN_SCORE), ("tg", URL_BEIDAN_GOALS),
                             ("htft", URL_BEIDAN_HTFT)):
                try:
                    play_map = parse_beidan_play(fetch(url))
                    for b in bd:
                        if play_map.get(b.get("code")):
                            b[key] = play_map[b["code"]]
                except Exception as e:  # noqa: BLE001
                    print(f"[warn] 北单{key}参考SP抓取失败: {e}", file=sys.stderr)
        if bd:
            # 保留旧 beidan 中今日已开赛但从在售页下线的场次（供「北」标显示）
            old_bd = old.get("beidan", []) if old else []
            recent_bd_map = {}
            for b in (old.get("recentBd") or []):
                if b and b.get("home") and b.get("away"):
                    recent_bd_map[(b["home"], b["away"])] = b
            fresh_bd_keys = {(b.get("home"), b.get("away")) for b in bd if b}
            for b in old_bd:
                if b and b.get("home") and b.get("away") and (b["home"], b["away"]) not in fresh_bd_keys:
                    recent_bd_map[(b["home"], b["away"])] = b
            new["beidan"] = bd
            new["recentBd"] = list(recent_bd_map.values())[-300:]
            # v207：北单赛果回填——足彩网过期行比分并入 beidan（带 score），供复盘结算；
            # 保留旧已评分行，容错：抓不到不影响在售同步
            try:
                scored_bd = parse_zg_beidan_results(fetch(ZG_URL_BEIDAN, encoding="utf-8"))
            except Exception as e:  # noqa: BLE001
                scored_bd = []
                print(f"[warn] 北单赛果回填失败: {e}", file=sys.stderr)
            keep = {(b.get("home"), b.get("away")) for b in new["beidan"]}
            for b in (old_bd + scored_bd):
                if b and b.get("score") and (b.get("home"), b.get("away")) not in keep:
                    new["beidan"].append(b)
                    keep.add((b.get("home"), b.get("away")))
            # v209：在售北单优先保留，完赛行只留最近 40 条，避免 cap 挤掉在售场次
            _on = [b for b in new["beidan"] if not b.get("score")]
            _done = [b for b in new["beidan"] if b.get("score")][-40:]
            new["beidan"] = _on + _done
        else:
            print("[warn] 北京单场未解析到在售场次，保留旧 beidan", file=sys.stderr)
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 北京单场页抓取失败，保留旧 beidan: {e}", file=sys.stderr)

    # 5.5) 固化半小时（30分钟）赔率快照对比（胜平负/让球/比分/总进球/半全场）
    try:
        hist_path = path.parent / "jc_odds_history.json"
        hist = json.loads(hist_path.read_text(encoding="utf-8")) if hist_path.exists() else {}
        now_ts = int(datetime.now(timezone.utc).timestamp())
        cutoff_ts = now_ts - 45 * 60
        target_ts = now_ts - 30 * 60
        active_keys = set()

        def process_list(sd, lst):
            for m in lst:
                if not m or not m.get("code"):
                    continue
                k = f"{sd}|{m['code']}"
                active_keys.add(k)
                snaps = [s for s in (hist.get(k) or []) if s.get("ts", 0) >= cutoff_ts]
                cur_snap = {
                    "ts": now_ts,
                    "at": datetime.now(BJ).strftime("%H:%M"),
                    "spf": m.get("spf"),
                    "rqspf": m.get("rqspf"),
                    "score": m.get("score"),
                    "tg": m.get("tg"),
                    "htft": m.get("htft"),
                }
                if not snaps or (now_ts - snaps[-1].get("ts", 0)) >= 240:
                    snaps.append(cur_snap)
                hist[k] = snaps[-10:]
                # 取最接近 30 分钟前的快照作为对比基准
                best = min(snaps, key=lambda s: abs(s.get("ts", 0) - target_ts)) if snaps else None
                if best and best.get("ts", 0) < now_ts:
                    m["prev30"] = {
                        "at": best.get("at", ""),
                        "spf": best.get("spf"),
                        "rqspf": best.get("rqspf"),
                        "score": best.get("score"),
                        "tg": best.get("tg"),
                        "htft": best.get("htft"),
                    }

        process_list(top_sd, new["matches"])
        for ud in new["upcomingDays"]:
            process_list(ud["salesDate"], ud["matches"])
        hist = {k: v for k, v in hist.items() if k in active_keys}
        hist_path.write_text(json.dumps(hist, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

        # 5.6) 持久化五项玩法初始开盘赔率（只首次写入/补缺，永不覆盖已记录的初盘）
        init_path = path.parent / "jc_odds_init.json"
        init_doc = json.loads(init_path.read_text(encoding="utf-8")) if init_path.exists() else {}
        init_map = init_doc.get("matches") if isinstance(init_doc, dict) and isinstance(init_doc.get("matches"), dict) else {}
        by_code = {}
        now_hm = datetime.now(BJ).strftime("%H:%M")

        def save_init(sd, lst):
            for m in lst:
                if not m or not m.get("code"):
                    continue
                k = f"{sd}|{m['code']}"
                rec = init_map.get(k)
                if not rec:
                    rec = {
                        "code": m["code"],
                        "at": now_hm,
                        "spf": m.get("spf"),
                        "rqspf": m.get("rqspf"),
                        "score": m.get("score") or {},
                        "tg": m.get("tg") or {},
                        "htft": m.get("htft") or {},
                    }
                    init_map[k] = rec
                else:
                    for mk in ("spf", "rqspf"):
                        if not rec.get(mk) and m.get(mk):
                            rec[mk] = m.get(mk)
                    for mk in ("score", "tg", "htft"):
                        cur_d = m.get(mk) or {}
                        old_d = rec.get(mk) or {}
                        if isinstance(cur_d, dict) and isinstance(old_d, dict):
                            for ok, ov in cur_d.items():
                                if ok not in old_d or old_d[ok] is None:
                                    old_d[ok] = ov
                            rec[mk] = old_d
                by_code[m["code"]] = rec

        save_init(top_sd, new["matches"])
        for ud in new["upcomingDays"]:
            save_init(ud["salesDate"], ud["matches"])
        init_map = {k: v for k, v in init_map.items() if k in active_keys}
        init_payload = {
            "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "matches": init_map,
            "byCode": by_code,
        }
        init_path.write_text(json.dumps(init_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    except Exception as e:
        print(f"[warn] jc_odds_history 处理异常: {e}", file=sys.stderr)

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
