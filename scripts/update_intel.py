import datetime
import hashlib
import json
import os
import re
import time
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

MATCHES_PATH = Path("matches.json")
LIVE_NOW_PATH = Path("live_now.json")
ZH_DICT_PATH = Path("data/zh_dict.json")
FPL_CACHE_PATH = Path("fpl_cache.json")
ALIASES_PATH = Path("scripts/team_aliases.json")
INTEL_PATH = Path("intel.json")

MAX_TEAMS_PER_RUN = int(os.getenv("MAX_INTEL_TEAMS", "80"))
PRIORITY_SECTIONS = ("matches", "beidan", "upcomingDays", "recentJc", "recentBd", "results")

TIER1_DOMAINS = (
    "bbc.co.uk", "skysports.com", "espn.com",
    "theguardian.com", "reuters.com", "goal.com", "transfermarkt"
)

EVENT_RULES = {
    "换帅/更衣室突发": [
        "sacked", "fired", "resigns", "parts ways", "dressing room", "bust-up",
        "manager leaves", "head coach", "下课", "解雇", "辞职", "换帅", "内讧", "更衣室", "突发", "欠薪", "罢训"
    ],
    "停赛": [
        "suspended", "suspension", "red card", "banned", "ban",
        "停赛", "红牌", "禁赛", "累计黄牌", "suspenso", "castigado"
    ],
    "伤病": [
        "injury", "injured", "ruled out", "hamstring", "acl", "knee", "ankle",
        "doubtful", "sidelined", "surgery", "absent", "miss", "knock",
        "受伤", "伤缺", "伤停", "拉伤", "缺阵", "手术", "报销", "出战成疑",
        "lesionado", "lesao", "baixas", "desfalque"
    ],
}

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; FootballIntelBot/3.0)"}


def norm_en(name: str) -> str:
    if not name:
        return ""
    s = unicodedata.normalize("NFKD", name.lower().strip())
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[._'\"/()-]", " ", s)
    s = re.sub(
        r"\b(fc|sc|cf|cd|ac|as|fk|sk|bk|if|ik|sv|ud|sd|rc|ca|cs|ss|us|uc|afc|sad|club|deportivo|futebol|futbol|sport|calcio)\b",
        " ",
        s,
    )
    s = re.sub(r"\butd\b", "united", s)
    s = re.sub(r"\bst\b", "saint", s)
    s = re.sub(r"\bmunchen\b", "munich", s)
    return re.sub(r"\s+", " ", s).strip()


def extract_name(val) -> str:
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, dict):
        for k in ("zh", "zhName", "cn", "name_zh", "name", "shortName"):
            v = val.get(k)
            if isinstance(v, str) and v.strip():
                return v.strip()
    return ""


def iter_match_objects(node):
    if isinstance(node, list):
        for item in node:
            yield from iter_match_objects(item)
    elif isinstance(node, dict):
        if "home" in node and "away" in node:
            yield node
        else:
            for sub_key in ("matches", "beidan", "list", "games", "fixtures", "items"):
                if sub_key in node:
                    yield from iter_match_objects(node[sub_key])


def load_zh_dict_maps() -> tuple[dict[str, str], dict[str, list[str]]]:
    """只读加载 data/zh_dict.json：构建 en_lower -> zh 与 zh -> [en...] 映射。"""
    en_to_zh: dict[str, str] = {}
    zh_to_en: dict[str, list[str]] = {}
    if not ZH_DICT_PATH.exists():
        return en_to_zh, zh_to_en
    try:
        data = json.loads(ZH_DICT_PATH.read_text(encoding="utf-8"))
        for en_k, zh_v in (data.get("teams_by_name") or {}).items():
            if not isinstance(en_k, str) or not isinstance(zh_v, str):
                continue
            ek, zv = en_k.strip().lower(), zh_v.strip()
            if not ek or not zv:
                continue
            en_to_zh[ek] = zv
            en_to_zh[norm_en(ek)] = zv
            zh_to_en.setdefault(zv, [])
            if en_k.strip() not in zh_to_en[zv]:
                zh_to_en[zv].append(en_k.strip())
    except Exception:
        pass
    return en_to_zh, zh_to_en


def load_aliases_config() -> tuple[dict[str, dict], dict[str, str]]:
    """雷速体育中文名基准表（最高优先级，覆盖 zh_dict 异写）。"""
    canonical_map: dict[str, dict] = {}
    reverse_index: dict[str, str] = {}
    if not ALIASES_PATH.exists():
        return canonical_map, reverse_index
    try:
        raw = json.loads(ALIASES_PATH.read_text(encoding="utf-8"))
        for leisu_name, cfg in raw.items():
            if leisu_name.startswith("_") or not isinstance(cfg, dict):
                continue
            canonical_map[leisu_name] = cfg
            keys = [leisu_name, cfg.get("en", ""), *cfg.get("aliases", [])]
            for k in keys:
                if isinstance(k, str) and k.strip():
                    reverse_index[k.strip().lower()] = leisu_name
                    ne = norm_en(k)
                    if ne:
                        reverse_index[ne] = leisu_name
    except Exception:
        pass
    return canonical_map, reverse_index


def load_fpl_injuries(reverse_index: dict[str, str], en_to_zh: dict[str, str]) -> dict[str, list[dict]]:
    """可选：复用仓库已有的 fpl_cache.json 提取零密钥英超官方伤停状态。"""
    out: dict[str, list[dict]] = {}
    if not FPL_CACHE_PATH.exists():
        return out
    try:
        raw = json.loads(FPL_CACHE_PATH.read_text(encoding="utf-8"))
        teams_by_id = {}
        for t in raw.get("teams", []) if isinstance(raw, dict) else []:
            if isinstance(t, dict) and t.get("id") and t.get("name"):
                teams_by_id[t["id"]] = t["name"]
        players = raw.get("elements", []) if isinstance(raw, dict) else []
        for p in players:
            if not isinstance(p, dict):
                continue
            status = (p.get("status") or "").lower()
            news = (p.get("news") or "").strip()
            if status not in ("i", "s", "d", "u") or not news:
                continue
            t_en = teams_by_id.get(p.get("team"), "")
            if not t_en:
                continue
            leisu = (
                reverse_index.get(t_en.lower())
                or reverse_index.get(norm_en(t_en))
                or en_to_zh.get(t_en.lower())
                or en_to_zh.get(norm_en(t_en))
                or t_en
            )
            out.setdefault(leisu, []).append({
                "player": p.get("web_name") or p.get("second_name") or "英超球员",
                "type": "停赛" if status == "s" else "伤病",
                "detail": news,
                "date": str(datetime.date.today()),
                "source": "FPL官方",
            })
    except Exception:
        pass
    return out


def collect_target_teams() -> tuple[dict[str, dict], dict[str, str], list[str], list[str]]:
    """竞彩优先：matches.json 在售竞彩场次（matches 数组）主客队排最前，
    其次 beidan/upcoming/recent/results 与 live_now，preset 豪门队垫底。
    返回 (teams, alias_index, unmapped, jingcai_team_names)。"""
    en_to_zh, zh_to_en = load_zh_dict_maps()
    canonical_map, reverse_index = load_aliases_config()
    alias_index = dict(reverse_index)
    teams: dict[str, dict] = {}
    unmapped: list[str] = []
    jingcai_names: list[str] = []

    def resolve_to_leisu(raw_name: str) -> tuple[str, str]:
        cleaned = raw_name.strip()
        low = cleaned.lower()
        ne = norm_en(cleaned)
        if low in reverse_index:
            leisu = reverse_index[low]
        elif ne in reverse_index:
            leisu = reverse_index[ne]
        elif low in en_to_zh:
            zh = en_to_zh[low]
            leisu = reverse_index.get(zh.lower(), zh)
        elif ne in en_to_zh:
            zh = en_to_zh[ne]
            leisu = reverse_index.get(zh.lower(), zh)
        else:
            leisu = cleaned

        preset = canonical_map.get(leisu, {})
        en_candidates = ([preset["en"]] if preset.get("en") else []) + zh_to_en.get(leisu, [])
        if not re.search(r"[\u4e00-\u9fff]", cleaned):
            en_candidates.insert(0, cleaned)
        en_name = next((x for x in en_candidates if x), "")
        return leisu, en_name

    def register_team(raw_name: str, is_jingcai: bool = False):
        if not raw_name or re.match(r"^Team [a-z0-9]{8,}$", raw_name, re.I):
            return
        leisu, en_name = resolve_to_leisu(raw_name)
        alias_index[raw_name.strip().lower()] = leisu
        ne = norm_en(raw_name)
        if ne:
            alias_index[ne] = leisu

        if is_jingcai and leisu not in jingcai_names:
            jingcai_names.append(leisu)
        preset = canonical_map.get(leisu)
        if not preset and not en_name and leisu not in unmapped:
            unmapped.append(leisu)

        if leisu not in teams:
            preset = preset or {}
            aliases = list(dict.fromkeys(
                [leisu, raw_name.strip()]
                + preset.get("aliases", [])
                + zh_to_en.get(leisu, [])[:4]
                + ([en_name] if en_name else [])
            ))
            teams[leisu] = {
                "en": en_name,
                "aliases": [a for a in aliases if a],
                "api_id": preset.get("api_id"),
            }
        elif en_name and not teams[leisu]["en"]:
            teams[leisu]["en"] = en_name
            if en_name not in teams[leisu]["aliases"]:
                teams[leisu]["aliases"].append(en_name)

    if MATCHES_PATH.exists():
        try:
            raw = json.loads(MATCHES_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for m in iter_match_objects(raw.get("matches") or []):
                    register_team(extract_name(m.get("home")), is_jingcai=True)
                    register_team(extract_name(m.get("away")), is_jingcai=True)
                sections = [raw.get(k) for k in PRIORITY_SECTIONS[1:] if k in raw]
            else:
                sections = [raw]
            for sec in sections:
                for m in iter_match_objects(sec):
                    register_team(extract_name(m.get("home")))
                    register_team(extract_name(m.get("away")))
        except Exception:
            pass

    if LIVE_NOW_PATH.exists():
        try:
            raw_live = json.loads(LIVE_NOW_PATH.read_text(encoding="utf-8"))
            for m in iter_match_objects(raw_live):
                register_team(extract_name(m.get("home")))
                register_team(extract_name(m.get("away")))
        except Exception:
            pass

    for leisu_name in canonical_map:
        register_team(leisu_name)

    # 竞彩球队置顶，保证 MAX_TEAMS_PER_RUN 截断时竞彩伤停必覆盖；其余保持原顺序
    ordered = {n: teams[n] for n in jingcai_names if n in teams}
    for n, meta in teams.items():
        ordered.setdefault(n, meta)
    print(f"[intel] 竞彩在售球队 {len(jingcai_names)} 支优先: {jingcai_names}")
    return ordered, alias_index, unmapped, jingcai_names


def fetch_rss(url: str, source_label: str, limit: int = 12) -> list[dict]:
    try:
        resp = requests.get(url, headers=HEADERS, timeout=15)
        resp.raise_for_status()
        root = ET.fromstring(resp.content)
        out = []
        for item in root.findall(".//item")[:limit]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            pub_date = (item.findtext("pubDate") or "").strip()
            if title:
                out.append({"title": title, "url": link, "pubDate": pub_date, "source": source_label})
        return out
    except Exception:
        return []


def classify_event(text: str) -> str | None:
    lower = text.lower()
    for category, keywords in EVENT_RULES.items():
        if any(k in lower for k in keywords):
            return category
    return None


# API-Football 免费额度 100 次/天：按联赛一次拉全联赛伤停（/injuries?league=&season=），
# 6 联赛 × 每4小时6轮 = 36 次/天，远低于额度；禁止逐队请求（80队一轮即爆）。
AF_INJURY_LEAGUES = (39, 140, 78, 135, 61, 94)  # 英超/西甲/德甲/意甲/法甲/葡超


def fetch_api_football_league_injuries(season: int, reverse_index: dict, en_to_zh: dict,
                                       canonical_map: dict) -> dict[str, list[dict]]:
    """按联赛批量拉结构化伤停，映射回雷速中文队名。无 key 时返回 {}。"""
    api_key = os.getenv("API_FOOTBALL_KEY", "").strip().strip('"').strip("'")
    if not api_key:
        print("[intel] API_FOOTBALL_KEY not set, skip structured injuries")
        return {}
    id_to_leisu = {cfg["api_id"]: name for name, cfg in canonical_map.items() if cfg.get("api_id")}
    cutoff = (datetime.date.today() - datetime.timedelta(days=30)).isoformat()
    out: dict[str, dict[str, dict]] = {}
    total_calls = 0
    for league_id in AF_INJURY_LEAGUES:
        try:
            resp = requests.get(
                "https://v3.football.api-sports.io/injuries",
                headers={"x-apisports-key": api_key},
                params={"league": league_id, "season": season},
                timeout=20,
            )
            total_calls += 1
            body = resp.json()
            errs = body.get("errors")
            if errs:
                print(f"[intel] AF injuries league={league_id} errors={errs}")
                continue
            rows = body.get("response", [])
            kept = 0
            for row in rows:
                player = row.get("player", {}) or {}
                team = row.get("team", {}) or {}
                fixture = row.get("fixture", {}) or {}
                fdate = (fixture.get("date") or "")[:10]
                if fdate and fdate < cutoff:
                    continue
                tname = team.get("name", "")
                leisu = (id_to_leisu.get(team.get("id"))
                         or reverse_index.get(tname.lower())
                         or reverse_index.get(norm_en(tname))
                         or en_to_zh.get(tname.lower())
                         or en_to_zh.get(norm_en(tname)))
                if not leisu:
                    continue
                leisu = reverse_index.get(leisu.lower(), leisu)
                ptype = (player.get("type") or "").lower()
                entry = {
                    "player": player.get("name", "未知球员"),
                    "type": "停赛" if "suspend" in ptype else "伤病",
                    "detail": player.get("reason") or "官方伤停名单",
                    "date": fdate,
                    "source": "API-Football",
                }
                bucket = out.setdefault(leisu, {})
                key = entry["player"].lower()
                if key not in bucket or fdate > bucket[key]["date"]:
                    bucket[key] = entry
                    kept += 1
            print(f"[intel] AF injuries league={league_id} rows={len(rows)} kept={kept}")
        except Exception as e:
            print(f"[intel] AF injuries league={league_id} failed: {type(e).__name__}")
    result = {k: sorted(v.values(), key=lambda x: x["date"], reverse=True) for k, v in out.items()}
    print(f"[intel] AF structured injuries: calls={total_calls} teams={len(result)} "
          f"entries={sum(len(v) for v in result.values())}")
    return result


# Sportmonks v3 伤停无独立端点（官方文档 2026 核实）：经 teams/{id}?include=sidelined.sideline;
# sidelined.player;sidelined.type 取当前缺阵，Starter 套餐包含。鉴权同 sync_sportmonks.py：
# api_token 查询参数。五大联赛 SM ID：英超8/西甲564/德甲82/意甲384/法甲301；
# 葡超 Primeira Liga=462（Sportmonks 官方页 league_id 核实 2026-12-23）探针加入：
# 套餐选定联赛只有五大，462 可能 403，逐联赛容错跳过不影响五大。
# 葡甲 Liga Portugal 2 的 ID 未确证，运行时经 /leagues/search 动态解析，不猜 ID。
# 流程：每联赛 leagues/{id}?include=currentSeason -> teams/seasons/{season_id} 列队匹配目标队
# -> 仅对命中的目标队逐队拉 sidelined。单轮硬顶 45 次（Starter 2000/小时，绰绰有余）。
# 无权限/404/空数据时打印日志跳过，绝不报错、绝不清空已有 intel 数据。
SM_LEAGUES = (8, 564, 82, 384, 301, 462)  # 五大 + 葡超462(探针)
SM_SEARCH_LEAGUES = ("Liga Portugal 2", "Championship")  # 葡甲/英冠: 动态解析ID探针(维塞乌/赫尔城/伊普斯维奇)
SM_PT_LEAGUE_IDS = {462}  # 葡超; 葡甲解析出的ID运行时并入
SM_API_BASE = "https://api.sportmonks.com/v3/football"
SM_MAX_CALLS = 80  # 探针+逐队，Starter 2000/小时绰绰有余


class SMHttpError(Exception):
    """Sportmonks HTTP 错误，携带状态码与响应 message（已截断、绝不含 token）。"""
    def __init__(self, status, message):
        self.status = status
        self.message = message
        super().__init__(f"HTTP {status}: {message}")

    @property
    def is_plan_denied(self) -> bool:
        m = (self.message or "").lower()
        return self.status == 403 and any(
            k in m for k in ("plan", "subscription", "access", "not included",
                             "upgrade", "permission", "forbidden", "trial"))


def _sm_get(path: str, token: str, counter: list) -> dict:
    counter[0] += 1
    if counter[0] > SM_MAX_CALLS:
        raise RuntimeError("sportmonks call budget exceeded")
    sep = "&" if "?" in path else "?"
    resp = requests.get(f"{SM_API_BASE}{path}{sep}api_token={token}",
                        headers={"User-Agent": "football-predictor-sync/1.0"}, timeout=25)
    if resp.status_code >= 400:
        msg = ""
        try:
            body = resp.json()
            msg = str(body.get("message") or body.get("error") or "")[:300]
        except Exception:
            msg = (resp.text or "")[:300]
        if token:
            msg = msg.replace(token, "***")
        raise SMHttpError(resp.status_code, msg or resp.reason or "")
    return resp.json()


def _resolve_leisu(tname: str, reverse_index: dict, en_to_zh: dict):
    leisu = (reverse_index.get(tname.lower()) or reverse_index.get(norm_en(tname))
             or en_to_zh.get(tname.lower()) or en_to_zh.get(norm_en(tname)))
    if leisu:
        leisu = reverse_index.get(leisu.lower(), leisu)
    return leisu


def _sm_rows(payload: dict) -> list:
    """提取 sidelined 行：兼容 list / {data:[...]} 两种嵌套。"""
    data = payload.get("data") or {}
    rows = data.get("sidelined") if isinstance(data, dict) else None
    if isinstance(rows, dict):
        rows = rows.get("data") or []
    return rows if isinstance(rows, list) else []


def _sm_sample_log(rows: list) -> None:
    """诊断：打印首条 raw 的 keys 与非敏感字段样例（绝不含 token）。"""
    for row in rows or []:
        if isinstance(row, dict):
            sample = {k: row.get(k) for k in
                      ("id", "player_id", "team_id", "season_id", "type_id",
                       "category", "sideline_id", "start_date", "end_date",
                       "completed", "games_missed") if k in row}
            print(f"[intel] SM raw sample keys={sorted(row.keys())} sample={sample}")
            return


def parse_sportmonks_sidelined(rows: list) -> list[dict]:
    """解析 sidelined 记录为统一伤停条目；只保留仍缺阵的。

    plain include=sidelined 的行只有 player_id/type_id/category/start/end/completed，
    没有 player/type 对象（2026-12-23 实测 Lazio raw=4 kept=0 即因此被全滤）。
    故：无 completed 时按 end_date 判定（空/未来=仍缺阵，过去=已复出）；
    无球员名时先用 player_id 占位，fetch 层再查 players/{id} 回填真名。
    """
    out = []
    today = datetime.date.today().isoformat()
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        completed = row.get("completed")
        if completed is True or str(completed).lower() in ("true", "1"):
            continue
        end = str(row.get("end_date") or "")[:10]
        if end and end < today:
            continue
        player = row.get("player") or {}
        if isinstance(player, list):
            player = player[0] if player else {}
        if isinstance(player, str):
            pname = player.strip()
        elif isinstance(player, dict):
            pname = (player.get("display_name") or player.get("name")
                     or player.get("common_name") or row.get("player_name") or "").strip()
        else:
            pname = ""
        player_id = row.get("player_id") or (player.get("id") if isinstance(player, dict) else None)
        if not pname and player_id:
            pname = f"球员#{player_id}"
        if not pname:
            continue
        typ = row.get("type") or {}
        type_name = (typ.get("name") if isinstance(typ, dict) else "") or ""
        sideline = row.get("sideline") or {}
        category = ""
        if isinstance(sideline, dict):
            category = sideline.get("category") or sideline.get("name") or ""
        category = category or row.get("category") or ""
        blob = f"{type_name} {category}".lower()
        is_susp = any(k in blob for k in ("suspend", "suspension", "red card", "yellow card", "ban"))
        detail = type_name or (str(category) if category else "") or "官方伤停名单"
        if row.get("games_missed"):
            detail = f"{detail}（已缺阵{row['games_missed']}场）"
        if end:
            detail = f"{detail}，预计{end}复出"
        start = str(row.get("start_date") or "")[:10]
        out.append({
            "player": pname,
            "type": "停赛" if is_susp else "伤病",
            "detail": detail,
            "date": start,
            "source": "Sportmonks",
            "_player_id": player_id,
        })
    return out


def _sm_resolve_player_names(out: dict, token: str, counter: list) -> None:
    """plain 版占位名回填：逐个查 players/{id}（上限40，Starter额度宽裕），失败保留占位。"""
    ids = []
    for entries in out.values():
        for e in entries:
            pid = e.pop("_player_id", None)
            if pid and str(e.get("player", "")).startswith("球员#") and pid not in ids:
                ids.append(pid)
    resolved = 0
    for pid in ids[:40]:
        try:
            payload = _sm_get(f"/players/{pid}", token, counter)
            d = payload.get("data") or {}
            name = (d.get("display_name") or d.get("name") or d.get("common_name") or "").strip()
            if name:
                for entries in out.values():
                    for e in entries:
                        if e.get("player") == f"球员#{pid}":
                            e["player"] = name
                resolved += 1
        except Exception as exc:
            print(f"[intel] SM player resolve id={pid} failed: {type(exc).__name__} (keep placeholder)")
    if ids:
        print(f"[intel] SM player names resolved {resolved}/{min(len(ids), 40)}")


def _sm_fixture_rows(payload: dict, team_id) -> list:
    """fixtures/between 返回 data=[fixture...]，每场含 sidelined；只取该队行。"""
    rows = []
    for fx in payload.get("data") or []:
        if not isinstance(fx, dict):
            continue
        sl = fx.get("sidelined")
        if isinstance(sl, dict):
            sl = sl.get("data") or []
        for r in sl or []:
            if isinstance(r, dict) and r.get("team_id") in (None, team_id):
                rows.append(r)
    return rows


def fetch_sportmonks_sidelined(target_names: set, reverse_index: dict,
                               en_to_zh: dict, jingcai_names: list | None = None) -> dict[str, list[dict]]:
    """拉五大联赛目标队的 Sportmonks 当前伤停，映射回雷速中文队名。无 token 返回 {}。

    探针定性：首队（优先竞彩队）依次试 ①嵌套 include ②纯 include=sidelined
    ③fixtures/between?include=sidelined；哪种通就全队用哪种，全不通则打印
    HTTP 状态码+message 定性后整源跳过，绝不 21 队逐个打失败请求耗额度。
    """
    token = os.getenv("SPORTMONKS_TOKEN", "").strip().strip('"').strip("'")
    if not token:
        print("[intel] SPORTMONKS_TOKEN not set, skip sportmonks sidelined")
        return {}
    jingcai = list(jingcai_names or [])
    counter = [0]
    out: dict[str, list[dict]] = {}
    matched_all: list[tuple] = []  # (league_id, team_id, tname, leisu)
    league_ids = list(SM_LEAGUES)
    pt_league_ids = set(SM_PT_LEAGUE_IDS)
    for q in SM_SEARCH_LEAGUES:
        try:
            found = _sm_get(f"/leagues/search/{urllib.parse.quote(q)}", token, counter)
            rows = found.get("data") or []
            hit = next((r for r in rows if isinstance(r, dict) and r.get("id")
                        and q.lower() in str(r.get("name") or "").lower()), None)
            if hit:
                league_ids.append(hit["id"]); pt_league_ids.add(hit["id"])
                print(f"[intel] SM search league {q!r} -> id={hit['id']} name={hit.get('name')!r} (探针)")
            else:
                print(f"[intel] SM search league {q!r} no exact hit rows={len(rows)} (skip)")
        except SMHttpError as e:
            print(f"[intel] SM search league {q!r} unavailable: HTTP {e.status} msg={e.message!r} (skip)")
        except Exception as e:
            print(f"[intel] SM search league {q!r} unavailable: {type(e).__name__} (skip)")
    for league_id in league_ids:
        try:
            lg = _sm_get(f"/leagues/{league_id}?include=currentSeason", token, counter)
            d = lg.get("data") or {}
            cs = d.get("currentseason") or d.get("currentSeason") or {}
            season_id = cs.get("id")
            if not season_id:
                print(f"[intel] SM league={league_id} no current season, skip")
                continue
            teams_payload = _sm_get(f"/teams/seasons/{season_id}", token, counter)
            listed = teams_payload.get("data") or []
            matched = []
            for t in listed:
                tname = t.get("name") or ""
                leisu = _resolve_leisu(tname, reverse_index, en_to_zh)
                if leisu and leisu in target_names and t.get("id"):
                    matched.append((league_id, t["id"], tname, leisu))
            matched_all.extend(matched)
            print(f"[intel] SM league={league_id} season={season_id} listed={len(listed)} "
                  f"matched={[m[2] for m in matched]}")
        except SMHttpError as e:
            print(f"[intel] SM league={league_id} unavailable: HTTP {e.status} msg={e.message!r} (skip)")
        except Exception as e:
            print(f"[intel] SM league={league_id} unavailable: {type(e).__name__} (skip)")

    sm_covered = {m[3] for m in matched_all}
    jc_in = [n for n in jingcai if n in sm_covered]
    jc_out = [n for n in jingcai if n not in sm_covered]
    print(f"[intel] SM 竞彩覆盖: SM联赛内(含葡超/葡甲探针) {len(jc_in)}/{len(jingcai)} {jc_in}; "
          f"范围外(靠RSS/FPL佐证) {jc_out}")
    if not matched_all:
        print(f"[intel] SM structured injuries: calls={counter[0]} teams=0 entries=0 (no matched teams)")
        return out

    seen_ids = set()
    matched_all = [m for m in matched_all if not (m[1] in seen_ids or seen_ids.add(m[1]))]
    # 竞彩队排前面，探针优先用竞彩队
    matched_all.sort(key=lambda m: 0 if m[3] in jingcai else 1)
    today = datetime.date.today()
    variants = [
        ("nested", lambda tid: f"/teams/{tid}?include=sidelined.sideline;sidelined.player;sidelined.type",
         lambda payload, tid: _sm_rows(payload)),
        ("player_type", lambda tid: f"/teams/{tid}?include=sidelined.player;sidelined.type",
         lambda payload, tid: _sm_rows(payload)),
        ("plain", lambda tid: f"/teams/{tid}?include=sidelined",
         lambda payload, tid: _sm_rows(payload)),
        ("fixtures", lambda tid: (f"/fixtures/between/{today.isoformat()}/"
                                  f"{(today + datetime.timedelta(days=14)).isoformat()}/{tid}"
                                  f"?include=sidelined;participants"),
         _sm_fixture_rows),
    ]
    # 探针跨联赛容错: 葡超/葡甲探针队若被套餐拒绝, 换下一联赛首队再探,
    # 绝不因探针联赛无权限而整源跳过(五大已验证可用)。
    probe_candidates = []
    _seen_lg = set()
    for m in matched_all:
        if m[0] not in _seen_lg:
            _seen_lg.add(m[0]); probe_candidates.append(m)
    mode = None
    probe = probe_candidates[0]
    probe_entries: list[dict] = []
    last_err = None
    denied_leagues = set()
    for cand in probe_candidates:
        for name_v, path_fn_v, rows_fn_v in variants:
            try:
                payload = _sm_get(path_fn_v(cand[1]), token, counter)
                rows = rows_fn_v(payload, cand[1])
                _sm_sample_log(rows)
                probe_entries = parse_sportmonks_sidelined(rows)
                mode = (name_v, path_fn_v, rows_fn_v)
                probe = cand
                print(f"[intel] SM probe variant={name_v} team={cand[2]} league={cand[0]} OK raw={len(rows)} "
                      f"kept={len(probe_entries)} msg={payload.get('message') or ''!r}")
                break
            except SMHttpError as e:
                last_err = e
                print(f"[intel] SM probe variant={name_v} team={cand[2]} league={cand[0]} failed: "
                      f"HTTP {e.status} msg={e.message!r}")
                if e.is_plan_denied:
                    denied_leagues.add(cand[0])
                    print(f"[intel] SM league={cand[0]} sidelined 套餐无权限(探针定性), 该联赛跳过")
                    break
            except Exception as e:
                print(f"[intel] SM probe variant={name_v} team={cand[2]} failed: {type(e).__name__}")
        if mode:
            break
    if mode is None:
        if last_err is not None and last_err.is_plan_denied:
            print("[intel] SM 定性: 套餐无 sidelined 权限 (403 plan/access)。"
                  "建议: 后台核查 token 所属套餐/功能范围或升级套餐；本源整轮跳过，不再重试耗额度。")
        elif last_err is not None:
            print(f"[intel] SM 定性: include 路径全失败，最后 HTTP {last_err.status} "
                  f"msg={last_err.message!r}（403=套餐权限/400=include参数/404=端点）；整源跳过。")
        print(f"[intel] SM structured injuries: calls={counter[0]} teams=0 entries=0 (probe failed)")
        return out
    if denied_leagues:
        print(f"[intel] SM 套餐无权限联赛(跳过): {sorted(denied_leagues)}")
    name, path_fn, rows_fn = mode
    if probe_entries:
        out.setdefault(probe[3], []).extend(probe_entries)
    for league_id, team_id, tname, leisu in matched_all:
        if (league_id, team_id) == (probe[0], probe[1]) or league_id in denied_leagues:
            continue
        try:
            payload = _sm_get(path_fn(team_id), token, counter)
            rows = rows_fn(payload, team_id)
            entries = parse_sportmonks_sidelined(rows)
            print(f"[intel] SM team={tname} variant={name} raw={len(rows)} kept={len(entries)}")
            if entries:
                out.setdefault(leisu, []).extend(entries)
        except SMHttpError as e:
            print(f"[intel] SM sidelined team={tname} failed: HTTP {e.status} msg={e.message!r} (skip)")
            if e.is_plan_denied:
                denied_leagues.add(league_id)
                print(f"[intel] SM league={league_id} 套餐无 sidelined 权限，该联赛余队跳过(不影响其他联赛)。")
        except Exception as e:
            print(f"[intel] SM sidelined team={tname} failed: {type(e).__name__} (skip)")
    _sm_resolve_player_names(out, token, counter)
    print(f"[intel] SM structured injuries: calls={counter[0]} teams={len(out)} "
          f"entries={sum(len(v) for v in out.values())} variant={name}")
    return out

def _player_key(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return norm_en(s)


def merge_structured_injuries(*sources: list[dict]) -> list[dict]:
    """同队同球员跨源合并去重：source 合并标注（如 API-Football+Sportmonks 双源佐证），
    detail 保留更具体者并拼接不同信息，date 取最新，任一源判停赛则记停赛。"""
    merged: dict[str, dict] = {}
    order: list[str] = []
    for entries in sources:
        for e in entries or []:
            key = _player_key(e.get("player", ""))
            if not key:
                continue
            if key not in merged:
                merged[key] = dict(e)
                order.append(key)
                continue
            cur = merged[key]
            srcs = []
            for src in (cur.get("source", "") + "+" + e.get("source", "")).split("+"):
                if src and src not in srcs:
                    srcs.append(src)
            cur["source"] = "+".join(srcs)
            if e.get("type") == "停赛":
                cur["type"] = "停赛"
            if (e.get("date") or "") > (cur.get("date") or ""):
                cur["date"] = e["date"]
            d_new, d_cur = (e.get("detail") or "").strip(), (cur.get("detail") or "").strip()
            if d_new and d_new.lower() not in d_cur.lower():
                cur["detail"] = f"{d_cur}；{d_new}" if d_cur and d_cur != "官方伤停名单" else d_new
            if len(e.get("player", "")) > len(cur.get("player", "")):
                cur["player"] = e["player"]
    return [merged[k] for k in order]


PT_TEAMS = {"布拉加", "维塞乌", "里斯本竞技", "埃斯托里尔"}


def fetch_team_news(leisu_name: str, en_name: str) -> tuple[list[dict], list[dict]]:
    zh_q = urllib.parse.quote(f'"{leisu_name}" (伤停 OR 伤缺 OR 停赛 OR 换帅 OR 突发 OR 雷速)')
    zh_url = f"https://news.google.com/rss/search?q={zh_q}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans"
    zh_items = fetch_rss(zh_url, "中文资讯索引", limit=10)

    en_items = []
    if en_name:
        en_q = urllib.parse.quote(f'"{en_name}" (injury OR injured OR suspended OR "ruled out" OR sacked)')
        en_url = f"https://news.google.com/rss/search?q={en_q}&hl=en-GB&gl=GB&ceid=GB:en"
        en_items = fetch_rss(en_url, "国际权威索引", limit=10)
    if leisu_name in PT_TEAMS and en_name:
        # 葡超/葡甲竞彩队结构化源可能无权限: 葡语定向检索强化佐证(lesionado=受伤/suspenso=停赛/baixas=缺阵名单)
        pt_q = urllib.parse.quote(f'"{en_name}" (lesionado OR suspenso OR baixas OR desfalque OR "fora do jogo")')
        pt_url = f"https://news.google.com/rss/search?q={pt_q}&hl=pt-PT&gl=PT&ceid=PT:pt-150"
        pt_items = fetch_rss(pt_url, "葡语资讯索引", limit=10)
        for it in pt_items:
            it["title"] = it["title"] + " [lesionado/suspenso]"  # 助 classify_event 命中伤病/停赛
        en_items = pt_items + en_items
        print(f"[intel] PT RSS {leisu_name}({en_name}) 葡语条目={len(pt_items)}")
    return zh_items, en_items


def parse_domain(url: str) -> str:
    try:
        return urllib.parse.urlparse(url).netloc.lower()
    except Exception:
        return ""


def prune_365_days(history: list[dict], today: datetime.date) -> list[dict]:
    cutoff = today - datetime.timedelta(days=365)
    kept, seen = [], set()
    for entry in history:
        d_str = (entry.get("date") or str(today))[:10]
        try:
            d = datetime.date.fromisoformat(d_str)
        except ValueError:
            d = today
            d_str = str(today)
        if d >= cutoff:
            fp = hashlib.md5(f"{d_str}|{entry.get('category')}|{entry.get('summary')}".encode("utf-8")).hexdigest()
            if fp not in seen:
                seen.add(fp)
                entry["date"] = d_str
                kept.append(entry)
    kept.sort(key=lambda x: x.get("date", ""), reverse=True)
    return kept[:150]


def load_existing_intel() -> dict:
    if INTEL_PATH.exists():
        try:
            return json.loads(INTEL_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"updatedAt": "", "teams": {}}


def main():
    now = datetime.datetime.now(datetime.timezone.utc)
    today = now.date()
    season = today.year if today.month >= 7 else today.year - 1

    existing = load_existing_intel()
    teams_out = existing.get("teams", {})
    en_to_zh, _ = load_zh_dict_maps()
    canonical_map, reverse_index = load_aliases_config()
    af_injuries = fetch_api_football_league_injuries(season, reverse_index, en_to_zh, canonical_map)
    fpl_injuries = load_fpl_injuries(reverse_index, en_to_zh)
    target_teams, alias_index, unmapped, jingcai_names = collect_target_teams()
    sm_injuries = fetch_sportmonks_sidelined(set(target_teams.keys()), reverse_index, en_to_zh,
                                             jingcai_names=jingcai_names)
    jc_structured = [n for n in jingcai_names
                     if fpl_injuries.get(n) or af_injuries.get(n) or sm_injuries.get(n)]
    print(f"[intel] 竞彩球队结构化伤停覆盖 {len(jc_structured)}/{len(jingcai_names)}: {jc_structured}; "
          f"未覆盖(仅RSS资讯佐证): {[n for n in jingcai_names if n not in jc_structured]}")

    global_feeds = (
        fetch_rss("https://feeds.bbci.co.uk/sport/football/rss.xml", "BBC Sport", 45)
        + fetch_rss("https://www.skysports.com/rss/12040", "Sky Sports", 45)
        + fetch_rss("https://www.espn.com/espn/rss/soccer/news", "ESPN FC", 45)
        + fetch_rss("https://www.theguardian.com/football/rss", "The Guardian", 45)
    )

    processed = 0
    for leisu_name, meta in target_teams.items():
        if processed >= MAX_TEAMS_PER_RUN:
            break
        processed += 1

        en_name = meta.get("en", "")
        aliases = [a.lower() for a in meta.get("aliases", [leisu_name]) if a and len(a) >= 2]

        structured_inj = merge_structured_injuries(
            fpl_injuries.get(leisu_name, []), af_injuries.get(leisu_name, []),
            sm_injuries.get(leisu_name, []))
        zh_raw, en_raw = fetch_team_news(leisu_name, en_name)

        tier1_hits = [
            item for item in global_feeds
            if any(a in item["title"].lower() for a in aliases)
        ]

        zh_events = [dict(i, category=classify_event(i["title"])) for i in zh_raw if classify_event(i["title"])]
        en_events = [dict(i, category=classify_event(i["title"])) for i in (en_raw + tier1_hits) if classify_event(i["title"])]

        cross_cats = {e["category"] for e in zh_events} & {e["category"] for e in en_events}
        has_structured = len(structured_inj) > 0

        zh_domains_by_cat: dict[str, set[str]] = {}
        for ev in zh_events:
            zh_domains_by_cat.setdefault(ev["category"], set()).add(parse_domain(ev["url"]) or ev["title"][:10])

        breaking_list = []
        seen_titles = set()
        for ev in (tier1_hits + en_events + zh_events):
            tk = ev["title"].strip().lower()
            if tk in seen_titles:
                continue
            seen_titles.add(tk)
            cat = ev.get("category") or classify_event(ev["title"])
            if not cat:
                continue

            is_tier1 = ev["source"] in ("BBC Sport", "Sky Sports", "ESPN FC", "The Guardian") or any(
                d in ev["url"].lower() for d in TIER1_DOMAINS
            )
            multi_zh = len(zh_domains_by_cat.get(cat, set())) >= 2

            if cat in cross_cats or (has_structured and cat in ("伤病", "停赛")) or (not en_name and multi_zh):
                confidence = "高可信（已交叉佐证）"
            elif is_tier1:
                confidence = "中可信（单一权威源）"
            else:
                confidence = "待核实（突发快讯）"

            breaking_list.append({
                "title": ev["title"],
                "category": cat,
                "confidence": confidence,
                "publishedAt": str(today),
                "source": ev["source"],
                "url": ev["url"],
            })
            if len(breaking_list) >= 10:
                break

        prev_history = teams_out.get(leisu_name, {}).get("history365d", [])
        new_history = [
            {
                "date": inj["date"] or str(today),
                "category": inj["type"],
                "summary": f"{inj['player']}：{inj['detail']}",
                "confidence": "高可信（已交叉佐证）" if (zh_events or en_events) else "中可信（单一权威源）",
                "source": inj["source"],
            }
            for inj in structured_inj
        ] + [
            {
                "date": str(today),
                "category": b["category"],
                "summary": b["title"],
                "confidence": b["confidence"],
                "source": b["source"],
            }
            for b in breaking_list
            if b["confidence"] != "待核实（突发快讯）"
        ]
        merged_history = prune_365_days(prev_history + new_history, today)

        high_cnt = sum(1 for b in breaking_list if b["category"] in ("伤病", "停赛") and "高可信" in b["confidence"])
        mid_cnt = sum(1 for b in breaking_list if b["category"] in ("伤病", "停赛") and "中可信" in b["confidence"])
        eff_units = max(high_cnt + mid_cnt * 0.5, min(len(structured_inj) * 0.45, 4))
        morale_alert = any(b["category"] == "换帅/更衣室突发" and "待核实" not in b["confidence"] for b in breaking_list)

        atk_penalty = -min(round(eff_units * 0.03 + (0.04 if morale_alert else 0.0), 3), 0.18)
        def_penalty = -min(round(eff_units * 0.025 + (0.04 if morale_alert else 0.0), 3), 0.16)

        teams_out[leisu_name] = {
            "enName": en_name,
            "impactModifier": {
                "attack": atk_penalty,
                "defense": def_penalty,
                "moraleAlert": morale_alert,
            },
            "activeInjuries": structured_inj[:12],
            "breakingNews": breaking_list,
            "history365d": merged_history,
        }
        time.sleep(0.28)

    output = {
        "updatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "namingStandard": "雷速体育中文队名基准",
        "teamCount": len(teams_out),
        "aliasIndex": alias_index,
        "unmappedTeams": unmapped[:80],
        "teams": teams_out,
    }
    INTEL_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
