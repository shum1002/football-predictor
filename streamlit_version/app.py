import streamlit as st
import requests
import numpy as np
import pandas as pd
from scipy.stats import poisson

st.set_page_config(page_title="全球足球比赛预测器", page_icon="⚽", layout="centered")
st.title("⚽ 全球足球比赛预测模型 (泊松分布)")
st.caption("v2：Dixon-Coles 低比分修正 · 主客场拆分 · 近期加权（半衰期约 10 场）· 状态动量修正 · 概率归一化")

with st.sidebar:
    st.header("数据源配置")
    api_key = st.text_input("输入 API-Football Key", type="password")
    st.caption("前往 dashboard.api-football.com 免费注册即可获取（每天 100 次免费请求）。")
    match_limit = st.slider("参考历史比赛场次", min_value=10, max_value=99, value=50)

BASE_URL = "https://v3.football.api-sports.io"

@st.cache_data(ttl=86400)
def search_team(name, key):
    res = requests.get(f"{BASE_URL}/teams", headers={"x-apisports-key": key}, params={"search": name})
    data = res.json().get("response", [])
    return {f"{item['team']['name']} ({item['team']['country']})": item['team']['id'] for item in data}

@st.cache_data(ttl=3600)
def get_team_stats(team_id, last_n, key):
    res = requests.get(
        f"{BASE_URL}/fixtures",
        headers={"x-apisports-key": key},
        params={"team": team_id, "last": last_n, "status": "FT"}
    )
    fixtures = res.json().get("response", [])
    # 按日期倒序（最近在前），做主客场拆分 + 近期加权
    fixtures = sorted(fixtures, key=lambda x: x["fixture"]["date"], reverse=True)
    agg = {"home": [0.0, 0.0, 0.0], "away": [0.0, 0.0, 0.0]}  # gf, ga, weight
    form_pts, form_w, cnt = 0.0, 0.0, 0
    for idx, f in enumerate(fixtures):
        is_home = f["teams"]["home"]["id"] == team_id
        gf = f["goals"]["home"] if is_home else f["goals"]["away"]
        ga = f["goals"]["away"] if is_home else f["goals"]["home"]
        if gf is None or ga is None:
            continue
        w = 0.5 ** (idx / 10)
        b = agg["home" if is_home else "away"]
        b[0] += gf * w
        b[1] += ga * w
        b[2] += w
        form_pts += (3 if gf > ga else 1 if gf == ga else 0) * w
        form_w += w
        cnt += 1
    if cnt == 0 or agg["home"][2] == 0 or agg["away"][2] == 0:
        return None
    return {
        "matches": cnt,
        "home_gf": agg["home"][0] / agg["home"][2],
        "home_ga": agg["home"][1] / agg["home"][2],
        "away_gf": agg["away"][0] / agg["away"][2],
        "away_ga": agg["away"][1] / agg["away"][2],
        "form": form_pts / form_w if form_w else 1.35,
    }

DC_RHO = -0.13


def dixon_coles_tau(x, y, lh, la, rho=DC_RHO):
    if x == 0 and y == 0:
        return 1 - lh * la * rho
    if x == 0 and y == 1:
        return 1 + lh * rho
    if x == 1 and y == 0:
        return 1 + la * rho
    if x == 1 and y == 1:
        return 1 - rho
    return 1.0


def predict_match(home_stats, away_stats):
    # 主客场拆分 + 状态动量修正
    home_exp = ((home_stats["home_gf"] + away_stats["away_ga"]) / 2) * 1.10
    away_exp = ((away_stats["away_gf"] + home_stats["home_ga"]) / 2) * 0.92
    form_diff = home_stats["form"] - away_stats["form"]
    home_exp *= (1 + 0.03 * form_diff)
    away_exp *= (1 - 0.03 * form_diff)
    home_exp = max(0.15, min(home_exp, 4.5))
    away_exp = max(0.15, min(away_exp, 4.5))
    max_goals = 9
    matrix = np.zeros((max_goals, max_goals))
    for i in range(max_goals):
        for j in range(max_goals):
            matrix[i, j] = (poisson.pmf(i, home_exp) * poisson.pmf(j, away_exp)
                            * dixon_coles_tau(i, j, home_exp, away_exp))
    total = matrix.sum()
    if total > 0:
        matrix = matrix / total
    home_win = np.sum(np.tril(matrix, -1))
    draw = np.sum(np.diag(matrix))
    away_win = np.sum(np.triu(matrix, 1))
    scores = sorted([(f"{i} - {j}", matrix[i, j]) for i in range(max_goals) for j in range(max_goals)], key=lambda x: x[1], reverse=True)[:5]
    return home_exp, away_exp, home_win, draw, away_win, scores

col1, col2 = st.columns(2)
with col1:
    home_query = st.text_input("主队名称（英文，如 Arsenal）")
with col2:
    away_query = st.text_input("客队名称（英文，如 Real Madrid）")

if api_key and home_query and away_query:
    home_candidates = search_team(home_query, api_key)
    away_candidates = search_team(away_query, api_key)
    if home_candidates and away_candidates:
        c1, c2 = st.columns(2)
        with c1:
            home_choice = st.selectbox("确认主队", list(home_candidates.keys()))
        with c2:
            away_choice = st.selectbox("确认客队", list(away_candidates.keys()))
        if st.button("开始预测", type="primary", use_container_width=True):
            with st.spinner("正在拉取历史战绩并计算..."):
                h_stats = get_team_stats(home_candidates[home_choice], match_limit, api_key)
                a_stats = get_team_stats(away_candidates[away_choice], match_limit, api_key)
            if not h_stats or not a_stats:
                st.error("未能获取到足够的历史完赛数据。")
            else:
                h_exp, a_exp, h_win, draw, a_win, top_scores = predict_match(h_stats, a_stats)
                m1, m2, m3 = st.columns(3)
                m1.metric("主胜", f"{h_win * 100:.1f}%", f"预期进球 {h_exp:.2f}")
                m2.metric("平局", f"{draw * 100:.1f}%")
                m3.metric("客胜", f"{a_win * 100:.1f}%", f"预期进球 {a_exp:.2f}")
                st.table(pd.DataFrame([(s, f"{p * 100:.1f}%") for s, p in top_scores], columns=["预测比分（主-客）", "出现概率"]))
    else:
        st.warning("未搜索到对应球队，请检查英文拼写或确认 API Key 是否有效。")
elif not api_key:
    st.info("请先在左侧输入你的免费 API-Football Key。")
