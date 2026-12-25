#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
schedule_completeness.py — 竞足+北单赛程完整性自动检索（大风 2026-12-25 底层逻辑）

每 30 分钟自动检索一次（.github/workflows/schedule-completeness.yml）：
  1. 核查 matches.json 竞足在售（matches+upcomingDays）与北单在售（beidan 无 score）
     对照来源清单：500彩票网（主）、足彩网（备，北单交叉核对）。
     发现缺失场次 → 自动补齐入库（赔率能拿到多少写多少，拿不到如实留空，不编造）。
  2. 排名回填：竞足 hr/ar 缺失时、北单 hr/ar 一律用现有积分榜缓存
     （football_data_cache / sportmonks_cache / kleague_cache）补该队联赛最新排名，
     并写 hrLg/arLg 标明排名所属联赛；缓存没有的联赛不显示、不编造。
  3. 队名统一：西悉尼流浪者 → 西悉尼漫步者（与竞足口径一致）。
保留字段 prev30/recentBd/recentJc 原样保留。无缺失无变化 → 不写文件（静默）。
来源抓取失败 → 跳过该源核查（不删数据、不报错退出），日志标明。
用法：python3 scripts/schedule_completeness.py [--offline] [matches.json 路径]
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync_jingcai as sj  # noqa: E402

# 联赛 id（API-Football 口径，与各 standings 缓存一致）→ 中文名
LG_CN = {"39": "英超", "40": "英冠", "41": "英甲", "42": "英乙", "140": "西甲",
         "141": "西乙", "135": "意甲", "136": "意乙", "78": "德甲", "79": "德乙",
         "61": "法甲", "62": "法乙", "88": "荷甲", "89": "荷乙", "94": "葡超",
         "71": "巴甲", "72": "巴乙", "2": "欧冠", "3": "欧联", "179": "苏超",
         "119": "丹超", "144": "比甲", "188": "澳超", "197": "希腊超",
         "98": "日职", "169": "中超", "203": "土超", "292": "韩K", "293": "韩K2"}
NAME_UNIFY = {"西悉尼流浪者": "西悉尼漫步者"}


def norm_en(s):
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"\b(fc|afc|cf|sc|ac|cd|rc|ud|sd|ca|club|de|the)\b", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def cn_to_en():
    """中文队名 → 英文名：team_aliases.json + js/cn_dict.js 的 JC_EN。"""
    out = {}
    try:
        ta = json.loads((ROOT / "scripts/team_aliases.json").read_text(encoding="utf-8"))
        for cn, v in ta.items():
            if isinstance(v, dict) and v.get("en"):
                out[cn] = v["en"]
                for a in v.get("aliases") or []:
                    if re.search(r"[一-鿿]", str(a)):
                        out.setdefault(str(a), v["en"])
    except Exception:
        pass
    try:
        txt = (ROOT / "js/cn_dict.js").read_text(encoding="utf-8")
        for m in re.finditer(r"const JC_EN = (\{.*?\});", txt, re.S):
            for cn, en in json.loads(m.group(1)).items():
                out.setdefault(cn, en)
        for m in re.finditer(r"Object\.assign\(JC_EN, (\{.*?\})\);", txt, re.S):
            for cn, en in json.loads(m.group(1)).items():
                out.setdefault(cn, en)
        # TEAM_CN 英→中全量反查（低级别联赛队名靠它）
        for en, cn in re.findall(r'"([^"]*[A-Za-z][^"]*)"\s*:\s*"([^"]*[一-鿿][^"]*)"', txt):
            if not re.search(r"[一-鿿]", en):
                out.setdefault(cn, en)
    except Exception:
        pass
    try:
        zd = json.loads((ROOT / "data/zh_dict.json").read_text(encoding="utf-8"))
        for en, cn in (zd.get("teams_by_name") or {}).items():
            out.setdefault(cn, en)
    except Exception:
        pass
    return out


def rank_index():
    """{norm_en(team): [(league_cn, position), ...]}，新鲜缓存优先。"""
    idx = {}
    for fname in ("football_data_cache.json", "openfoot_cache.json", "goalapi_cache.json",
                  "sportmonks_cache.json", "kleague_cache.json"):
        try:
            d = json.loads((ROOT / fname).read_text(encoding="utf-8"))
        except Exception:
            continue
        for lid, lg in (d.get("leagues") or {}).items():
            cn = LG_CN.get(str(lid))
            if not cn:
                continue
            for row in lg.get("standings") or []:
                pos, name = row.get("position"), row.get("team_name")
                if pos and name:
                    idx.setdefault(norm_en(name), [])
                    if not any(c == cn for c, _ in idx[norm_en(name)]):
                        idx[norm_en(name)].append((cn, int(pos)))
    return idx



# 北单常见中文简称 → 英文名（积分榜缓存 team_name 口径，2026-12-25 补）
CN_EN_EXTRA = {
    "中央海岸水手": "Central Coast Mariners", "墨尔本城": "Melbourne City",
    "奥克兰FC": "Auckland FC", "悉尼FC": "Sydney FC", "纽卡斯尔喷气机": "Newcastle Jets",
    "阿德莱德联": "Adelaide United", "伯明翰": "Birmingham", "南安普顿": "Southampton",
    "卡迪夫城": "Cardiff", "女王公园": "QPR", "布莱克本": "Blackburn",
    "布里斯托尔城": "Bristol City", "德比郡": "Derby", "斯旺西": "Swansea",
    "普雷斯顿": "Preston", "朴茨茅斯": "Portsmouth", "林肯城": "Lincoln",
    "查尔顿": "Charlton", "沃特福德": "Watford", "米尔沃尔": "Millwall",
    "米德尔斯堡": "Middlesbrough", "西布罗姆维奇": "West Brom", "诺维奇": "Norwich",
    "谢菲联": "Sheffield United", "雷克瑟姆": "Wrexham", "圣吉罗斯": "St. Gilloise",
    "圣图尔登": "St Truiden", "标准列日": "Standard", "根特": "Gent",
    "沙勒罗瓦": "Charleroi", "洛默尔": "Lommel SK", "科特赖克": "Kortrijk",
    "色格拉布鲁日": "Cercle Brugge", "AFC温布尔登": "AFC Wimbledon", "伯顿": "Burton",
    "剑桥联": "Cambridge", "卢顿": "Luton", "哈德斯菲尔德": "Huddersfield",
    "唐卡斯特": "Doncaster", "巴恩斯利": "Barnsley", "布拉德福德": "Bradford",
    "布罗姆利": "Bromley", "布莱克浦": "Blackpool", "彼得堡联": "Peterboro",
    "斯托克港": "Stockport", "斯蒂夫尼奇": "Stevenage", "普利茅斯": "Plymouth",
    "曼斯菲尔德": "Mansfield", "牛津联": "Oxford", "米尔顿凯恩斯": "Milton Keynes Dons",
    "维冈竞技": "Wigan", "莱顿东方": "Leyton Orient", "诺茨郡": "Notts County",
    "谢周三": "Sheffield Weds", "雷丁": "Reading", "韦康比流浪者": "Wycombe",
    "什鲁斯伯里": "Shrewsbury", "克劳利": "Crawley Town", "克鲁": "Crewe",
    "切尔滕汉姆": "Cheltenham", "切斯特菲尔德": "Chesterfield", "北安普顿": "Northampton",
    "吉林汉姆": "Gillingham", "埃克塞特城": "Exeter", "奥尔德姆": "Oldham",
    "巴尼特": "Barnet", "布里斯托流浪": "Bristol Rvs", "弗利特伍德": "Fleetwood Town",
    "斯文登": "Swindon", "格林斯比": "Grimsby", "沃尔索尔": "Walsall",
    "特兰米尔流浪": "Tranmere", "科尔切斯特联": "Colchester", "索尔福德市": "Salford",
    "约克城": "York", "纽波特郡": "Newport County", "维尔港": "Port Vale",
    "罗奇代尔": "Rochdale", "罗瑟汉姆": "Rotherham", "阿克灵顿": "Accrington",
    "圣约翰斯通": "St Johnstone", "邓迪FC": "Dundee", "凯勒雷斯": "Carrarese",
    "切塞纳": "Cesena", "南蒂罗尔": "Sudtirol", "史泰比亚": "Juve Stabia",
    "巴勒莫": "Palermo", "恩波利": "Empoli", "摩德纳": "Modena", "阿雷佐": "Arezzo",
    "阿韦利诺": "Avellino", "考文垂": "Coventry",
}

CN_EN = {**cn_to_en(), **CN_EN_EXTRA}
RANKS = rank_index()


def lookup_rank(cn_name, league_cn):
    """返回 (rank, rank_league_cn) 或 (None, None)。同联赛优先，否则取实际所在联赛。"""
    en = CN_EN.get(cn_name) or CN_EN.get(NAME_UNIFY.get(cn_name, ""))
    cands = RANKS.get(norm_en(en)) if en else None
    if not cands:
        cands = RANKS.get(norm_en(cn_name))
    if not cands:
        return None, None
    for cn, pos in cands:
        if cn == league_cn:
            return pos, cn
    return cands[0][1], cands[0][0]


def enrich_ranks(rows, kind):
    filled = have = total = 0
    for m in rows:
        for side, rk, lgk in (("home", "hr", "hrLg"), ("away", "ar", "arLg")):
            total += 1
            if m.get(rk):
                have += 1
                continue
            pos, lg = lookup_rank(m.get(side, ""), m.get("league", ""))
            if pos:
                m[rk] = pos
                if lg and lg != m.get("league"):
                    m[lgk] = lg
                have += 1
                filled += 1
    print(f"[sched] {kind} 排名覆盖 {have}/{total}（本轮新填 {filled}）")
    return filled


def fetch_retry(url, encoding="gbk", tries=2):
    last = None
    for _ in range(tries):
        try:
            return sj.fetch(url, timeout=25, encoding=encoding)
        except Exception as e:  # noqa: BLE001
            last = e
    raise last


def main():
    args = [a for a in sys.argv[1:] if a != "--offline"]
    offline = "--offline" in sys.argv
    path = Path(args[0]) if args else ROOT / "matches.json"
    d = json.loads(path.read_text(encoding="utf-8"))
    before = json.dumps(d, ensure_ascii=False, sort_keys=True)
    added_jc, added_bd = [], []

    # 队名统一
    for rows in [d.get("matches") or [], d.get("beidan") or []] + \
            [day.get("matches") or [] for day in d.get("upcomingDays") or []]:
        for m in rows:
            for side in ("home", "away"):
                if m.get(side) in NAME_UNIFY:
                    m[side] = NAME_UNIFY[m[side]]

    if not offline:
        # --- 竞足完整性：500 主赛程清单 vs matches.json ---
        try:
            src = sj.parse_main(fetch_retry(sj.URL_MAIN))
            have = {(d.get("salesDate"), m.get("code")) for m in d.get("matches") or []}
            for day in d.get("upcomingDays") or []:
                have |= {(day.get("salesDate"), m.get("code")) for m in day.get("matches") or []}
            for m in src.values():
                key = (m.get("_sales"), m.get("code"))
                if key in have:
                    continue
                nm = {k: v for k, v in m.items() if not k.startswith("_")}
                nm.setdefault("score", {})
                nm.setdefault("tg", {})
                nm.setdefault("htft", {})
                if key[0] == d.get("salesDate"):
                    d.setdefault("matches", []).append(nm)
                else:
                    day = next((x for x in d.setdefault("upcomingDays", [])
                                if x.get("salesDate") == key[0]), None)
                    if day is None:
                        day = {"salesDate": key[0], "dateLabel": key[0], "matches": []}
                        d["upcomingDays"].append(day)
                        d["upcomingDays"].sort(key=lambda x: x.get("salesDate") or "")
                    day.setdefault("matches", []).append(nm)
                added_jc.append(f"{key[0]} {key[1]} {nm.get('home')} vs {nm.get('away')}")
            print(f"[sched] 竞足核查：500 在售 {len(src)} 场，缺失补齐 {len(added_jc)} 场")
        except Exception as e:  # noqa: BLE001
            print(f"[sched] 竞足核查跳过（500 抓取失败：{e}）")

        # --- 北单完整性：500 + 足彩网双清单 vs beidan 在售 ---
        bd = d.setdefault("beidan", [])
        have_bd = {(b.get("salesDate"), str(b.get("code"))) for b in bd if not b.get("score")}
        src_bd = []
        try:
            src_bd += sj.parse_beidan(fetch_retry(sj.URL_BEIDAN))
            print(f"[sched] 北单核查：500 在售 {len(src_bd)} 场")
        except Exception as e:  # noqa: BLE001
            print(f"[sched] 北单 500 核查跳过（抓取失败：{e}）")
        try:
            zg = sj.parse_zg_beidan(fetch_retry(sj.ZG_URL_BEIDAN, encoding="utf-8"), bd)
            print(f"[sched] 北单核查：足彩网在售 {len(zg)} 场")
            src_bd += zg
        except Exception as e:  # noqa: BLE001
            print(f"[sched] 北单足彩网核查跳过（抓取失败：{e}）")
        for b in src_bd:
            key = (b.get("salesDate"), str(b.get("code")))
            if key in have_bd or not b.get("home") or not b.get("away"):
                continue
            nb = dict(b)
            nb["home"] = NAME_UNIFY.get(nb["home"], nb["home"])
            nb["away"] = NAME_UNIFY.get(nb["away"], nb["away"])
            nb.setdefault("oddsSrc", "完整性补齐（500/足彩网赛程清单）")
            bd.append(nb)
            have_bd.add(key)
            added_bd.append(f"{key[0]} BD{key[1]} {nb['home']} vs {nb['away']}")
        print(f"[sched] 北单缺失补齐 {len(added_bd)} 场")
        for line in added_jc + added_bd:
            print(f"[sched] 补齐：{line}")

    # 北单去重（salesDate+code，保留字段更全的一条）
    seen = {}
    for b in d.get("beidan") or []:
        k = (b.get("salesDate"), str(b.get("code")), bool(b.get("score")))
        if k not in seen or len(b) > len(seen[k]):
            seen[k] = b
    d["beidan"] = list(seen.values())  # 保持原顺序，只去重

    jc_rows = list(d.get("matches") or [])
    for day in d.get("upcomingDays") or []:
        jc_rows += day.get("matches") or []
    enrich_ranks(jc_rows, "竞足")
    enrich_ranks([b for b in d["beidan"] if not b.get("score")], "北单在售")

    after = json.dumps(d, ensure_ascii=False, sort_keys=True)
    if after == before:
        print("[sched] 无缺失无变化，不写文件")
        return 0
    path.write_text(json.dumps(d, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
    print(f"[sched] 已写回 {path}（补竞足 {len(added_jc)}、补北单 {len(added_bd)}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
