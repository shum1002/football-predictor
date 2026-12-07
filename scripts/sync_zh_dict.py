#!/usr/bin/env python3
"""
自动抓取 ESPN 足球赛程中未收录的 league_id 和 team_id，
调用大模型 API 生成中国大陆规范中文译名，并永久写回 data/zh_dict.json。
"""

import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timedelta
from urllib.request import Request, urlopen

DICT_PATH = os.path.join("data", "zh_dict.json")

LEAGUE_SLUGS = [
    "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "uefa.europa", "uefa.nations", "chn.1", "jpn.1", "aus.1", "eng.2", "esp.2", "ita.2", "ger.2", "fra.2", "ned.1", "por.1", "bel.1", "tur.1", "sco.1", "sui.1", "aut.1", "den.1", "swe.1", "nor.1", "gre.1", "cze.1", "rou.1", "cyp.1", "isr.1", "irl.1", "eng.3", "ned.2", "tur.2", "aut.2", "den.2", "swe.2", "nor.2", "usa.1", "ksa.1", "arg.1", "bra.1", "mex.1", "arg.2", "bra.2", "chi.1", "col.1", "per.1", "uru.1", "mex.2", "ind.1", "tha.1", "idn.1", "mys.1", "gha.1", "caf.champions", "fifa.world", "fifa.wwc", "usa.nwsl", "uefa.europa.conf", "eng.league_cup", "concacaf.nations.league", "fifa.friendly", "concacaf.leagues.cup", "campeones.cup", "usa.nwsl.cup", "fifa.shebelieves", "uefa.wchampions", "fifa.w.champions_cup", "eng.w.1", "eng.fa", "esp.copa_del_rey", "ger.dfb_pokal", "ita.coppa_italia", "fra.coupe_de_france", "esp.super_cup", "ita.super_cup", "fra.super_cup", "ger.playoff.relegation", "ger.super_cup", "eng.charity", "eng.w.promotion.relegation", "concacaf.womens.championship", "fifa.wworldq.uefa", "fifa.friendly.w", "usa.open", "conmebol.libertadores", "concacaf.champions", "fifa.worldq.uefa", "fifa.wcq.ply", "fifa.worldq.concacaf", "fifa.worldq.afc", "fifa.worldq.caf", "fifa.worldq.conmebol", "fifa.worldq.ofc", "fifa.wwcq.ply", "uefa.w.nations", "usa.w.usl.1", "uefa.champions_qual", "uefa.wchampions_qual", "eng.w.fa", "eng.w.league_cup", "esp.w.1", "esp.copa_de_la_reina", "fra.w.1", "ned.cup", "sco.tennents", "sco.cis", "aus.w.1", "ksa.kings.cup", "por.taca.portugal", "caf.nations", "afc.champions", "caf.nations_qual", "afc.cup", "fifa.cwc", "fifa.olympics", "fifa.w.olympics", "concacaf.gold", "concacaf.gold_qual", "concacaf.w.gold", "concacaf.confederations_playoff", "concacaf.w.champions_cup", "uefa.euro", "uefa.euroq", "uefa.weuro", "uefa.euro_u21", "uefa.super_cup", "conmebol.america", "conmebol.america.femenina", "usa.usl.1", "usa.usl.l1", "usa.usl.l1.cup", "mex.w.1", "global.finalissima", "global.u20.intercontinental_cup", "global.w.finalissima", "fifa.world.u20", "afc.asian.cup", "afc.w.asian.cup", "afc.cupq", "aff.championship", "caf.w.nations", "caf.championship", "can.w.nsl", "uefa.europa_qual", "uefa.europa.conf_qual", "uefa.w.europa", "fifa.intercontinental_cup", "afc.champions_qual", "afc.cup_qual", "club.friendly", "nonfifa", "rus.1", "rus.1.promotion.relegation", "bel.promotion.relegation", "fra.1.promotion.relegation", "por.1.promotion.relegation", "global.club_challenge", "ned.supercup", "global.pinatar_cup", "friendly.emirates_cup", "esp.joan_gamper", "jpn.world_challenge", "global.arnold.clark_cup", "fifa.conmebol.olympicsq", "fifa.concacaf.olympicsq", "fifa.w.concacaf.olympicsq", "fifa.world.u17", "fifa.wworld.u17", "uefa.euro_u21_qual", "uefa.euro.u19", "fifa.friendly_u21", "ger.2.promotion.relegation", "eng.trophy", "eng.4", "eng.5", "eng.fa_qual", "sco.1.promotion.relegation", "sco.2", "sco.2.promotion.relegation", "sco.challenge", "sco.tennents_qual", "ned.playoff.relegation", "ned.3.promotion.relegation", "ned.w.knvb_cup", "ned.w.1", "swe.1.promotion.relegation", "nor.1.promotion.relegation", "conmebol.sudamericana", "conmebol.recopa", "arg.copa", "arg.copa_de_la_superliga", "arg.trofeo_de_la_campeones", "arg.supercopa", "arg.supercopa.internacional", "arg.3", "bra.supercopa_do_brazil", "bra.copa_do_brazil", "bra.camp.carioca", "bra.camp.paulista", "bra.camp.gaucho", "bra.camp.mineiro", "chi.super_cup", "chi.1.promotion.relegation", "chi.copa_chi", "uru.2", "col.superliga", "col.copa", "par.1", "par.1.supercopa", "ecu.1", "ven.1", "bol.ply.rel", "bol.copa", "bol.1", "mex.campeon", "concacaf.central.american.cup", "concacaf.champions_cup", "concacaf.u23", "hon.1", "crc.1", "gua.1", "slv.1", "fifa.intercontinental.cup", "afc.saff.championship", "chn.1.promotion.relegation", "ind.2", "global.gulf_cup", "caf.cosafa", "caf.confed", "rsa.1", "usa.ncaa.m.1", "usa.ncaa.w.1"
]


def normalize_name(name: str) -> str:
    if not name:
        return ""
    text = unicodedata.normalize("NFD", name)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    text = text.lower()
    text = re.sub(r"[.\-_'\"/()]", " ", text)
    text = re.sub(
        r"\b(fc|sc|cf|cd|ac|as|fk|sk|bk|if|ik|sv|ud|sd|rc|ca|cs|ss|us|uc|afc|sad|club|deportivo|futebol|futbol|sport|calcio)\b",
        " ",
        text,
    )
    return re.sub(r"\s+", " ", text).strip()


def http_get_json(url: str, timeout: int = 15) -> dict:
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 FootballZhSync/1.0"})
    with urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_espn_entities():
    leagues_found = {}
    teams_found = {}

    dates = [
        (datetime.utcnow() + timedelta(days=offset)).strftime("%Y%m%d")
        for offset in (-1, 0, 1)
    ]

    for slug in LEAGUE_SLUGS:
        for d in dates:
            url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates={d}"
            try:
                data = http_get_json(url)
            except Exception as exc:
                print(f"[WARN] 拉取失败 {slug} ({d}): {exc}")
                continue

            for lg in data.get("leagues", []):
                lg_name = lg.get("name") or lg.get("abbreviation") or slug
                leagues_found[slug.lower()] = lg_name

            for event in data.get("events", []):
                for comp in event.get("competitions", []):
                    for competitor in comp.get("competitors", []):
                        team = competitor.get("team", {})
                        tid = str(team.get("id", "")).strip()
                        tname = team.get("displayName") or team.get("shortDisplayName") or team.get("name")
                        if tid and tname:
                            teams_found[tid] = {
                                "name": tname,
                                "league": slug.lower(),
                            }
    return leagues_found, teams_found


def translate_with_llm(missing_leagues: dict, missing_teams: dict) -> dict:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

    if not api_key:
        print("[ERROR] 未配置 OPENAI_API_KEY，跳过自动翻译。")
        return {"leagues": {}, "teams": {}}

    prompt_payload = {
        "leagues": missing_leagues,
        "teams": missing_teams,
    }

    system_prompt = (
        "你是专业足球数据编辑。请将输入的英文足球联赛名和球队名翻译为中国大陆体育媒体（懂球帝/雷速体育/新浪体育）标准中文简称。\n"
        "严格遵守：\n"
        "1. 注意根据 league 字段区分同名联赛，例如 ita.2 是意乙，bra.2 是巴乙。\n"
        "2. 球队名输出简洁规范的中文名（例如 Athletic Club -> 毕尔巴鄂竞技，Al Ittihad -> 吉达联合）。\n"
        "3. 仅返回合法的 JSON 对象，结构为 {\"leagues\": {\"id\": \"中文\"}, \"teams\": {\"id\": \"中文\"}}，不要包含任何多余文字或 Markdown 标记。"
    )

    body = json.dumps({
        "model": model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(prompt_payload, ensure_ascii=False)},
        ],
    }).encode("utf-8")

    req = Request(
        f"{base_url}/chat/completions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )

    with urlopen(req, timeout=60) as resp:
        res_data = json.loads(resp.read().decode("utf-8"))
        content = res_data["choices"][0]["message"]["content"]
        return json.loads(content)


def main():
    if not os.path.exists(DICT_PATH):
        print(f"[ERROR] 找不到词库文件: {DICT_PATH}")
        sys.exit(1)

    with open(DICT_PATH, "r", encoding="utf-8") as f:
        zh_dict = json.load(f)

    zh_dict.setdefault("leagues_by_id", {})
    zh_dict.setdefault("leagues_by_name", {})
    zh_dict.setdefault("teams_by_id", {})
    zh_dict.setdefault("teams_by_name", {})

    leagues_found, teams_found = fetch_espn_entities()
    print(f"[INFO] 扫描完成：发现 {len(leagues_found)} 个联赛，{len(teams_found)} 支球队")

    missing_leagues = {
        lid: name for lid, name in leagues_found.items()
        if lid not in zh_dict["leagues_by_id"]
    }
    missing_teams = {
        tid: info for tid, info in teams_found.items()
        if tid not in zh_dict["teams_by_id"]
    }

    still_missing_teams = {}
    auto_filled = 0
    for tid, info in missing_teams.items():
        cleaned = normalize_name(info["name"])
        if cleaned in zh_dict["teams_by_name"]:
            zh_dict["teams_by_id"][tid] = zh_dict["teams_by_name"][cleaned]
            auto_filled += 1
        else:
            still_missing_teams[tid] = info

    print(f"[INFO] 本地兜底匹配回填 {auto_filled} 支球队；待翻译联赛 {len(missing_leagues)} 个，待翻译球队 {len(still_missing_teams)} 支")

    if not missing_leagues and not still_missing_teams:
        if auto_filled > 0:
            with open(DICT_PATH, "w", encoding="utf-8") as f:
                json.dump(zh_dict, f, ensure_ascii=False, indent=2)
            print("[INFO] 已保存本地回填的新 team_id。")
        else:
            print("[INFO] 词库已完整，无需更新。")
        return

    team_items = list(still_missing_teams.items())
    batch_size = 40
    for i in range(0, max(1, len(team_items)), batch_size):
        batch_teams = dict(team_items[i : i + batch_size])
        batch_leagues = missing_leagues if i == 0 else {}
        if not batch_leagues and not batch_teams:
            continue

        translated = translate_with_llm(batch_leagues, batch_teams)
        for lid, zh_name in translated.get("leagues", {}).items():
            if zh_name:
                zh_dict["leagues_by_id"][lid] = zh_name.strip()

        for tid, zh_name in translated.get("teams", {}).items():
            if zh_name:
                clean_zh = zh_name.strip()
                zh_dict["teams_by_id"][tid] = clean_zh
                if tid in batch_teams:
                    cleaned_en = normalize_name(batch_teams[tid]["name"])
                    if cleaned_en:
                        zh_dict["teams_by_name"][cleaned_en] = clean_zh

    with open(DICT_PATH, "w", encoding="utf-8") as f:
        json.dump(zh_dict, f, ensure_ascii=False, indent=2)

    print("[SUCCESS] 中文词库更新完成并已写回 data/zh_dict.json")


if __name__ == "__main__":
    main()
