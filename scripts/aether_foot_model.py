#!/usr/bin/env python3
"""
AETHER-Foot v1.1 — 自适应时空博弈与认知不确定性足球预测引擎（完整正式版）
==========================================================================
专为 github.com/shum1002/football-predictor 零成本 GitHub Actions 架构设计。
依赖：仅需 numpy + scipy（可选安装 lightgbm，未安装时自动无缝降级为内置 NumPy RPS-Softmax 残差学习器）。

核心六大能力：
  0. 自动中英文队名归一映射 (TeamAliasResolver)：
     自动读取 data/zh_dict.json、scripts/team_aliases.json 与 js/cn_dict.js，
     打通中文竞彩/北单与英文 Club Elo / 国际均赔 / PlayerElo / football-data 历史赛果。
  L1 实力与攻防潜变量层：
     - 时间衰减分层 Dixon-Coles MLE（带 Empirical Bayes L2 先验收缩，根治小样本 λ 极值）
     - 动态 Glicko-2 状态空间引擎（同时输出实力 μ 与认知不确定性 φ）
     - COM-Poisson（广义泊松，自适应低离散防守战与高离散对攻战）
  L2 战术风格克制 + 非线性残差层：
     - 4D 战术风格向量 + 双线性克制交互项 v_H^T W v_A（打破一维实力传递性）
     - Walk-Forward 表格残差学习器（LightGBM / 内置 NumPy RPS-Softmax，捕捉运气回归均值、疲劳、阵容差）
  L3 市场微观结构与信息不对称门控层：
     - Shin (1993) 内幕交易去水模型（精确修正冷门长尾偏置，优于 Power Method）
     - 市场-模型分歧归因门控（动态区分“临场内幕异动”与“公众情绪溢价 / Value Bet”）
  L4 动态博弈状态机与联合一致校准层：
     - Game-State Hawkes Process（比分状态依赖 + 失球自激效应的向量化 90 分钟蒙特卡洛）
     - 认知不确定性贝叶斯收缩（输出置信区间 ±pp 与动态降档 Fractional Kelly）
     - 边缘约束矩阵重平衡（保证 1X2、让球、大小球、BTTS、精准比分 100% 数学自洽）
  L5 严格跨日去重 Walk-Forward 影子赛马场：
     - 按日分批零穿越评估 RPS、Brier、Log-Loss、ECE 与高置信区校准度，输出 aether_arena_report.json。

运行方式：
  python3 scripts/aether_foot_model.py --repo-dir . --backtest --predict-today
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from scipy.optimize import brentq, minimize
from scipy.special import gammaln

try:
    import lightgbm as lgb  # type: ignore
    HAS_LGBM = True
except Exception:
    HAS_LGBM = False

CST = timezone(timedelta(hours=8))
MAX_GOALS = 8


# =============================================================================
# 通用工具函数与中英文队名归一映射 (TeamAliasResolver)
# =============================================================================

def norm_name(s: Any) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", str(s or "").lower())


class TeamAliasResolver:
    """
    自动汇总仓库内 data/zh_dict.json、scripts/team_aliases.json、js/cn_dict.js，
    用并查集将同一支球队的中/英文/缩写别名统一映射到同一个规范键 (canonical key)。
    """

    def __init__(self) -> None:
        self.parent: Dict[str, str] = {}

    def _find(self, x: str) -> str:
        if x not in self.parent:
            self.parent[x] = x
            return x
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ka, kb = norm_name(a), norm_name(b)
        if not ka or not kb or ka == kb:
            return
        ra, rb = self._find(ka), self._find(kb)
        if ra != rb:
            # 优先保留中文规范键作为根，方便调试阅读
            a_zh = bool(re.search(r"[\u4e00-\u9fff]", ra))
            b_zh = bool(re.search(r"[\u4e00-\u9fff]", rb))
            if b_zh and not a_zh:
                self.parent[ra] = rb
            else:
                self.parent[rb] = ra

    def canonical(self, name: Any) -> str:
        k = norm_name(name)
        if not k:
            return ""
        return self._find(k) if k in self.parent else k

    def load_from_repo(self, repo: Path) -> int:
        pairs = 0
        # 1. data/zh_dict.json
        zh_p = repo / "data" / "zh_dict.json"
        if zh_p.exists():
            try:
                j = json.loads(zh_p.read_text(encoding="utf-8"))
                for en, cn in (j.get("teams_by_name") or {}).items():
                    self.union(cn, en)
                    pairs += 1
            except Exception:
                pass

        # 2. scripts/team_aliases.json
        al_p = repo / "scripts" / "team_aliases.json"
        if al_p.exists():
            try:
                j = json.loads(al_p.read_text(encoding="utf-8"))
                for cn, info in j.items():
                    if cn.startswith("_") or not isinstance(info, dict):
                        continue
                    if info.get("en"):
                        self.union(cn, info["en"])
                        pairs += 1
                    for a in (info.get("aliases") or []):
                        self.union(cn, a)
                        pairs += 1
            except Exception:
                pass

        # 3. js/cn_dict.js (解析 TEAM_CN 映射)
        cd_p = repo / "js" / "cn_dict.js"
        if cd_p.exists():
            try:
                raw = cd_p.read_text(encoding="utf-8", errors="ignore")
                # 仅截取 TEAM_CN 区块（在 COUNTRY_CN 之前）
                cut = raw.find("const COUNTRY_CN")
                chunk = raw[:cut] if cut != -1 else raw[:55000]
                for en, cn in re.findall(r'"([^"\\]{2,60})"\s*:\s*"([^"\\]*[\u4e00-\u9fff][^"\\]*)"', chunk):
                    self.union(cn, en)
                    pairs += 1
            except Exception:
                pass
        # 4. intel.json (aliasIndex + enName)
        intel_p = repo / "intel.json"
        if intel_p.exists():
            try:
                ij = json.loads(intel_p.read_text(encoding="utf-8"))
                for alias_k, std_cn in (ij.get("aliasIndex") or {}).items():
                    self.union(std_cn, alias_k)
                    pairs += 1
                for std_cn, info in (ij.get("teams") or {}).items():
                    if isinstance(info, dict) and info.get("enName"):
                        self.union(std_cn, info["enName"])
                        pairs += 1
            except Exception:
                pass
        return pairs


def safe_prob3(p: np.ndarray | List[float]) -> np.ndarray:
    arr = np.asarray(p, dtype=np.float64)
    arr = np.where(np.isfinite(arr), np.maximum(arr, 1e-6), 1e-6)
    s = float(arr.sum())
    if s <= 0:
        return np.array([1.0 / 3, 1.0 / 3, 1.0 / 3], dtype=np.float64)
    arr = arr / s
    arr = np.clip(arr, 1e-6, 1.0)
    return arr / float(arr.sum())


def outcome_from_score(hg: int, ag: int) -> int:
    """0=主胜(H), 1=平局(D), 2=客胜(A)"""
    return 0 if hg > ag else (1 if hg == ag else 2)


def calc_rps(probs: np.ndarray, outcome: int) -> float:
    """Ranked Probability Score（越小越好；均匀基线=0.2222）"""
    p = safe_prob3(probs)
    cp1, cp2 = p[0], p[0] + p[1]
    cy1 = 1.0 if outcome == 0 else 0.0
    cy2 = 1.0 if outcome <= 1 else 0.0
    return 0.5 * ((cp1 - cy1) ** 2 + (cp2 - cy2) ** 2)


def calc_brier(probs: np.ndarray, outcome: int) -> float:
    """三项 Brier Score（越小越好；均匀基线=0.6667）"""
    p = safe_prob3(probs)
    y = np.zeros(3, dtype=np.float64)
    y[outcome] = 1.0
    return float(np.sum((p - y) ** 2))


def calc_logloss(probs: np.ndarray, outcome: int) -> float:
    p = safe_prob3(probs)
    return float(-math.log(max(1e-6, float(p[outcome]))))


def evaluate_predictions(probs_list: List[np.ndarray], outcomes: List[int]) -> Dict[str, Any]:
    n = len(outcomes)
    if n == 0:
        return {"n": 0}
    rps_arr = [calc_rps(p, y) for p, y in zip(probs_list, outcomes)]
    brier_arr = [calc_brier(p, y) for p, y in zip(probs_list, outcomes)]
    ll_arr = [calc_logloss(p, y) for p, y in zip(probs_list, outcomes)]
    hits = sum(1 for p, y in zip(probs_list, outcomes) if int(np.argmax(p)) == y)

    bins = [(0.33, 0.40), (0.40, 0.50), (0.50, 0.60), (0.60, 0.70), (0.70, 1.01)]
    ece = 0.0
    cal_bins = []
    for lo, hi in bins:
        sub = [(float(np.max(p)), int(np.argmax(p)) == y) for p, y in zip(probs_list, outcomes) if lo <= float(np.max(p)) < hi]
        if sub:
            mp = sum(x[0] for x in sub) / len(sub)
            ac = sum(1 for x in sub if x[1]) / len(sub)
            ece += (len(sub) / n) * abs(ac - mp)
            cal_bins.append({
                "range": f"[{lo:.2f},{min(hi, 1.0):.2f})",
                "n": len(sub),
                "mean_pred": round(mp * 100, 1),
                "actual_hit": round(ac * 100, 1),
                "gap_pp": round((ac - mp) * 100, 1),
            })

    hi_sub = [(float(np.max(p)), int(np.argmax(p)) == y) for p, y in zip(probs_list, outcomes) if float(np.max(p)) >= 0.60]
    hi_hit = (sum(1 for x in hi_sub if x[1]) / len(hi_sub) * 100) if hi_sub else None

    pred_dist = [0, 0, 0]
    for p in probs_list:
        pred_dist[int(np.argmax(p))] += 1

    return {
        "n": n,
        "hit_rate_pct": round(hits / n * 100, 2),
        "rps": round(float(np.mean(rps_arr)), 4),
        "brier": round(float(np.mean(brier_arr)), 4),
        "logloss": round(float(np.mean(ll_arr)), 4),
        "ece_pct": round(ece * 100, 2),
        "hi60_n": len(hi_sub),
        "hi60_hit_pct": round(hi_hit, 1) if hi_hit is not None else None,
        "pred_dist_pct": [round(c / n * 100, 1) for c in pred_dist],
        "calibration_bins": cal_bins,
    }


def parse_date_ts(d_str: Any) -> float:
    if not d_str:
        return 0.0
    s = str(d_str).strip()
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%SZ", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(s[:len(fmt) + 2].rstrip("Z"), fmt.rstrip("Z"))
            return dt.timestamp()
        except Exception:
            continue
    m = re.search(r"(\d{4}-\d{2}-\d{2})", s)
    if m:
        try:
            return datetime.strptime(m.group(1), "%Y-%m-%d").timestamp()
        except Exception:
            pass
    return 0.0


# =============================================================================
# L1-A: 时间衰减分层 Dixon-Coles MLE（带 Empirical Bayes L2 先验收缩）
# =============================================================================

@dataclass
class MatchRecord:
    date_ts: float
    league: str
    home: str  # canonical key
    away: str  # canonical key
    hg: int
    ag: int
    weight: float = 1.0


class HierarchicalDixonColesMLE:
    def __init__(self, xi_days: float = 120.0, l2_reg: float = 2.0, min_matches: int = 20):
        self.xi_days = xi_days
        self.l2_reg = l2_reg
        self.min_matches = min_matches
        self.attack: Dict[str, float] = {}
        self.defense: Dict[str, float] = {}
        self.team_n: Dict[str, float] = {}
        self.league_mu: Dict[str, float] = {}
        self.league_gamma: Dict[str, float] = {}
        self.global_mu: float = math.log(1.32)
        self.global_gamma: float = 0.22
        self.rho: float = -0.10
        self.fitted: bool = False

    def fit(self, matches: List[MatchRecord], ref_ts: Optional[float] = None) -> "HierarchicalDixonColesMLE":
        if len(matches) < self.min_matches:
            return self
        if ref_ts is None:
            ref_ts = max(m.date_ts for m in matches)

        teams = sorted({m.home for m in matches} | {m.away for m in matches})
        t_idx = {t: i for i, t in enumerate(teams)}
        n_t = len(teams)

        lg_h, lg_a = defaultdict(list), defaultdict(list)
        all_h, all_a = [], []
        for m in matches:
            lg_h[m.league].append(m.hg)
            lg_a[m.league].append(m.ag)
            all_h.append(m.hg)
            all_a.append(m.ag)

        g_h = max(0.6, float(np.mean(all_h)))
        g_a = max(0.5, float(np.mean(all_a)))
        self.global_mu = math.log(g_a)
        self.global_gamma = math.log(g_h / g_a)

        for lg in lg_h:
            n_l = len(lg_h[lg])
            prior_n = 15.0
            lh_m = (sum(lg_h[lg]) + prior_n * g_h) / (n_l + prior_n)
            la_m = (sum(lg_a[lg]) + prior_n * g_a) / (n_l + prior_n)
            self.league_mu[lg] = math.log(max(0.5, la_m))
            self.league_gamma[lg] = float(np.clip(math.log(max(0.5, lh_m) / max(0.5, la_m)), -0.15, 0.45))

        h_ids = np.array([t_idx[m.home] for m in matches], dtype=np.int32)
        a_ids = np.array([t_idx[m.away] for m in matches], dtype=np.int32)
        hg = np.array([min(m.hg, MAX_GOALS) for m in matches], dtype=np.float64)
        ag = np.array([min(m.ag, MAX_GOALS) for m in matches], dtype=np.float64)
        mu_arr = np.array([self.league_mu.get(m.league, self.global_mu) for m in matches], dtype=np.float64)
        gm_arr = np.array([self.league_gamma.get(m.league, self.global_gamma) for m in matches], dtype=np.float64)

        days_ago = np.maximum(0.0, (ref_ts - np.array([m.date_ts for m in matches], dtype=np.float64)) / 86400.0)
        weights = np.exp(-days_ago / max(1.0, self.xi_days)) * np.array([m.weight for m in matches], dtype=np.float64)

        eff_n = np.zeros(n_t, dtype=np.float64)
        np.add.at(eff_n, h_ids, weights)
        np.add.at(eff_n, a_ids, weights)

        x0 = np.zeros(2 * n_t + 1, dtype=np.float64)
        x0[-1] = -0.08
        reg = self.l2_reg
        m00 = (hg == 0) & (ag == 0)
        m01 = (hg == 0) & (ag == 1)
        m10 = (hg == 1) & (ag == 0)
        m11 = (hg == 1) & (ag == 1)

        def neg_log_lik_and_grad(x: np.ndarray) -> Tuple[float, np.ndarray]:
            att = x[:n_t]
            dfn = x[n_t:2 * n_t]
            rho = float(np.clip(x[-1], -0.22, 0.15))

            log_lh = np.clip(mu_arr + gm_arr + att[h_ids] - dfn[a_ids], -2.2, 1.6)
            log_la = np.clip(mu_arr + att[a_ids] - dfn[h_ids], -2.2, 1.6)
            lh, la = np.exp(log_lh), np.exp(log_la)

            ll = weights * (hg * log_lh - lh + ag * log_la - la)
            tau = np.ones_like(lh)
            tau[m00] = np.clip(1.0 - lh[m00] * la[m00] * rho, 0.15, 2.5)
            tau[m01] = np.clip(1.0 + lh[m01] * rho, 0.15, 2.5)
            tau[m10] = np.clip(1.0 + la[m10] * rho, 0.15, 2.5)
            tau[m11] = np.clip(1.0 - rho, 0.15, 2.5)
            ll = ll + weights * np.log(tau)

            nll = -float(np.sum(ll)) + 0.5 * reg * float(np.sum(att * att) + np.sum(dfn * dfn)) + 2.0 * (rho + 0.08) ** 2

            d_log_lh = weights * (lh - hg)
            d_log_la = weights * (la - ag)
            g_rho = 4.0 * (rho + 0.08)

            if np.any(m00):
                t00 = tau[m00]
                d_log_lh[m00] += weights[m00] * (lh[m00] * la[m00] * rho) / t00
                d_log_la[m00] += weights[m00] * (lh[m00] * la[m00] * rho) / t00
                g_rho += float(np.sum(weights[m00] * (lh[m00] * la[m00]) / t00))
            if np.any(m01):
                t01 = tau[m01]
                d_log_lh[m01] -= weights[m01] * (lh[m01] * rho) / t01
                g_rho -= float(np.sum(weights[m01] * lh[m01] / t01))
            if np.any(m10):
                t10 = tau[m10]
                d_log_la[m10] -= weights[m10] * (la[m10] * rho) / t10
                g_rho -= float(np.sum(weights[m10] * la[m10] / t10))
            if np.any(m11):
                t11 = tau[m11]
                g_rho += float(np.sum(weights[m11] / t11))

            g_att = reg * att
            g_dfn = reg * dfn
            np.add.at(g_att, h_ids, d_log_lh)
            np.add.at(g_att, a_ids, d_log_la)
            np.add.at(g_dfn, a_ids, -d_log_lh)
            np.add.at(g_dfn, h_ids, -d_log_la)

            grad = np.empty_like(x)
            grad[:n_t] = g_att
            grad[n_t:2 * n_t] = g_dfn
            grad[-1] = g_rho
            return nll, grad

        bounds = [(-1.3, 1.3)] * (2 * n_t) + [(-0.22, 0.15)]
        res = minimize(neg_log_lik_and_grad, x0, method="L-BFGS-B", jac=True, bounds=bounds, options={"maxiter": 120})

        att_hat = res.x[:n_t] - float(np.mean(res.x[:n_t]))
        dfn_hat = res.x[n_t:2 * n_t] - float(np.mean(res.x[n_t:2 * n_t]))
        self.attack = {teams[i]: float(att_hat[i]) for i in range(n_t)}
        self.defense = {teams[i]: float(dfn_hat[i]) for i in range(n_t)}
        self.team_n = {teams[i]: float(eff_n[i]) for i in range(n_t)}
        self.rho = float(np.clip(res.x[-1], -0.22, 0.15))
        self.fitted = True
        return self

    def predict_lambdas(self, home_k: str, away_k: str, league: str = "") -> Tuple[float, float, float]:
        mu = self.league_mu.get(league, self.global_mu)
        gm = self.league_gamma.get(league, self.global_gamma)
        ah, dh = self.attack.get(home_k, 0.0), self.defense.get(home_k, 0.0)
        aa, da = self.attack.get(away_k, 0.0), self.defense.get(away_k, 0.0)
        lh = float(np.clip(math.exp(mu + gm + ah - da), 0.30, 3.60))
        la = float(np.clip(math.exp(mu + aa - dh), 0.25, 3.40))
        nh, na = self.team_n.get(home_k, 0.0), self.team_n.get(away_k, 0.0)
        conf = math.sqrt((nh / (nh + 4.0)) * (na / (na + 4.0)))
        return lh, la, conf


# =============================================================================
# L1-B: 动态 Glicko-2 状态空间引擎
# =============================================================================

class DynamicGlicko2Engine:
    def __init__(self, init_r: float = 1500.0, init_rd: float = 220.0, home_adv: float = 55.0):
        self.init_r = init_r
        self.init_rd = init_rd
        self.home_adv = home_adv
        self.scale = 173.7178
        self.ratings: Dict[str, List[float]] = {}

    def seed_from_elo(self, elo_map: Dict[str, float]) -> None:
        for k, elo in elo_map.items():
            if k and k not in self.ratings:
                self.ratings[k] = [float(elo), 90.0, 0.0]

    def get(self, team_k: str, now_ts: float = 0.0) -> Tuple[float, float]:
        if team_k not in self.ratings:
            return self.init_r, self.init_rd
        r, rd, last_ts = self.ratings[team_k]
        if now_ts > 0 and last_ts > 0 and now_ts > last_ts:
            days = min(180.0, (now_ts - last_ts) / 86400.0)
            rd = min(self.init_rd, math.sqrt(rd * rd + (days / 30.0) * (18.0 ** 2)))
        return r, rd

    def update(self, home_k: str, away_k: str, hg: int, ag: int, ts: float = 0.0) -> None:
        rh, rdh = self.get(home_k, ts)
        ra, rda = self.get(away_k, ts)
        mu_h, phi_h = (rh - 1500.0) / self.scale, rdh / self.scale
        mu_a, phi_a = (ra - 1500.0) / self.scale, rda / self.scale
        ha = self.home_adv / self.scale

        def g(phi: float) -> float:
            return 1.0 / math.sqrt(1.0 + 3.0 * phi * phi / (math.pi ** 2))

        def E(m1: float, m2: float, phi2: float) -> float:
            return 1.0 / (1.0 + math.exp(-g(phi2) * (m1 - m2)))

        s_h = 1.0 if hg > ag else (0.5 if hg == ag else 0.0)
        s_a = 1.0 - s_h
        mov = 1.0 + 0.18 * math.log1p(abs(hg - ag))
        eh = E(mu_h + ha, mu_a, phi_a)
        ea = 1.0 - eh
        vh = 1.0 / max(1e-6, (g(phi_a) ** 2) * eh * (1.0 - eh))
        va = 1.0 / max(1e-6, (g(phi_h) ** 2) * ea * (1.0 - ea))

        phi_h_star = math.sqrt(phi_h * phi_h + 0.04 ** 2)
        phi_a_star = math.sqrt(phi_a * phi_a + 0.04 ** 2)
        new_phi_h = 1.0 / math.sqrt(1.0 / (phi_h_star ** 2) + mov / vh)
        new_phi_a = 1.0 / math.sqrt(1.0 / (phi_a_star ** 2) + mov / va)
        new_mu_h = mu_h + (new_phi_h ** 2) * mov * g(phi_a) * (s_h - eh)
        new_mu_a = mu_a + (new_phi_a ** 2) * mov * g(phi_h) * (s_a - ea)

        self.ratings[home_k] = [1500.0 + new_mu_h * self.scale, max(45.0, new_phi_h * self.scale), ts]
        self.ratings[away_k] = [1500.0 + new_mu_a * self.scale, max(45.0, new_phi_a * self.scale), ts]

    def predict_probs_and_uncertainty(self, home_k: str, away_k: str, now_ts: float = 0.0) -> Tuple[np.ndarray, float, float]:
        rh, rdh = self.get(home_k, now_ts)
        ra, rda = self.get(away_k, now_ts)
        diff = (rh + self.home_adv) - ra
        combined_rd = math.sqrt(rdh * rdh + rda * rda)
        epistemic_u = float(np.clip((combined_rd - 65.0) / 245.0, 0.08, 1.0))

        denom = math.sqrt(400.0 ** 2 + (combined_rd * 1.35) ** 2)
        p_h_raw = 1.0 / (1.0 + 10.0 ** (-diff / denom))
        p_a_raw = 1.0 - p_h_raw
        raw = np.array([p_h_raw, 0.78 * math.sqrt(p_h_raw * p_a_raw), p_a_raw], dtype=np.float64)
        return safe_prob3(raw), diff, epistemic_u


# =============================================================================
# L1-C: COM-Poisson + Dixon-Coles 矩阵
# =============================================================================

def com_poisson_pmf(lam: float, nu: float = 1.0, max_k: int = MAX_GOALS) -> np.ndarray:
    ks = np.arange(max_k + 1, dtype=np.float64)
    lam_adj = max(0.08, lam + (nu - 1.0) / (2.0 * max(0.3, nu)))
    log_p = ks * (nu * math.log(lam_adj)) - nu * gammaln(ks + 1.0)
    log_p -= np.max(log_p)
    p = np.exp(log_p)
    return p / float(np.sum(p))


def build_com_dc_matrix(lh: float, la: float, rho: float = -0.10, nu: float = 1.02) -> np.ndarray:
    ph = com_poisson_pmf(lh, nu=nu, max_k=MAX_GOALS)
    pa = com_poisson_pmf(la, nu=nu, max_k=MAX_GOALS)
    mat = np.outer(ph, pa)
    mat[0, 0] *= max(0.15, 1.0 - lh * la * rho)
    mat[0, 1] *= max(0.15, 1.0 + lh * rho)
    mat[1, 0] *= max(0.15, 1.0 + la * rho)
    mat[1, 1] *= max(0.15, 1.0 - rho)
    s = float(mat.sum())
    return mat / s if s > 0 else mat


# =============================================================================
# L2-A: 4D 战术风格克制矩阵
# =============================================================================

class TacticalArchetypeEngine:
    def __init__(self) -> None:
        self.history: Dict[str, List[Tuple[int, int, int]]] = defaultdict(list)
        self.W_h = np.array([
            [ 0.04,  0.02, -0.05,  0.05],
            [ 0.03, -0.02, -0.06,  0.04],
            [ 0.05,  0.04, -0.02,  0.02],
            [-0.03, -0.02,  0.01,  0.03],
        ], dtype=np.float64)
        self.W_a = self.W_h.copy()

    def add_match(self, home_k: str, away_k: str, hg: int, ag: int) -> None:
        self.history[home_k].append((hg, ag, 1))
        self.history[away_k].append((ag, hg, 0))

    def style_vector(self, team_k: str) -> np.ndarray:
        recs = self.history.get(team_k, [])[-15:]
        if len(recs) < 3:
            return np.zeros(4, dtype=np.float64)
        gfs = np.array([r[0] for r in recs], dtype=np.float64)
        gas = np.array([r[1] for r in recs], dtype=np.float64)
        h_mask = np.array([r[2] == 1 for r in recs])
        a_mask = ~h_mask

        tempo = np.clip(((gfs + gas).mean() - 2.65) / 1.0, -1.5, 1.5)
        dominance = np.clip((gfs - gas).mean() / 1.2, -1.5, 1.5)
        h_gd = (gfs[h_mask] - gas[h_mask]).mean() if np.any(h_mask) else 0.0
        a_gd = (gfs[a_mask] - gas[a_mask]).mean() if np.any(a_mask) else 0.0
        counter_style = np.clip((a_gd - h_gd) / 1.2, -1.5, 1.5)
        volatility = np.clip((np.std(gas) - 1.0) / 0.8, -1.5, 1.5)
        return np.array([tempo, dominance, counter_style, volatility], dtype=np.float64)

    def matchup_adjustment(self, home_k: str, away_k: str) -> Tuple[float, float, Dict[str, Any]]:
        vh = self.style_vector(home_k)
        va = self.style_vector(away_k)
        dh = float(np.clip(vh @ self.W_h @ va, -0.10, 0.10))
        da = float(np.clip(va @ self.W_a @ vh, -0.10, 0.10))
        return math.exp(dh), math.exp(da), {
            "home_style": [round(float(x), 2) for x in vh],
            "away_style": [round(float(x), 2) for x in va],
            "delta_h_pct": round((math.exp(dh) - 1.0) * 100, 1),
            "delta_a_pct": round((math.exp(da) - 1.0) * 100, 1),
        }


# =============================================================================
# L2-B: 表格残差学习器（LightGBM / 内置 NumPy RPS-Softmax）
# =============================================================================

class TabularResidualLearner:
    def __init__(self) -> None:
        self.model = None
        self.W: Optional[np.ndarray] = None
        self.mu_x: Optional[np.ndarray] = None
        self.sd_x: Optional[np.ndarray] = None
        self.backend: str = "none"
        self.fitted: bool = False

    def fit(self, X: np.ndarray, y: np.ndarray) -> "TabularResidualLearner":
        n, d = X.shape
        if n < 60:
            return self
        self.mu_x = np.mean(X, axis=0)
        self.sd_x = np.where(np.std(X, axis=0) > 1e-6, np.std(X, axis=0), 1.0)
        Xs = (X - self.mu_x) / self.sd_x

        if HAS_LGBM and n >= 120:
            clf = lgb.LGBMClassifier(
                objective="multiclass",
                num_class=3,
                n_estimators=60,
                max_depth=3,
                num_leaves=7,
                learning_rate=0.04,
                min_child_samples=20,
                subsample=0.8,
                colsample_bytree=0.8,
                reg_alpha=1.0,
                reg_lambda=5.0,
                verbose=-1,
                random_state=42,
            )
            clf.fit(Xs, y)
            self.model = clf
            self.backend = "lightgbm"
            self.fitted = True
            return self

        Xb = np.hstack([Xs, np.ones((n, 1), dtype=np.float64)])
        Y_oh = np.eye(3, dtype=np.float64)[y.astype(int)]
        C_y1, C_y2 = Y_oh[:, 0], Y_oh[:, 0] + Y_oh[:, 1]
        reg = 8.0 / max(1.0, n / 100.0)

        def loss_and_grad(w_flat: np.ndarray) -> Tuple[float, np.ndarray]:
            W = w_flat.reshape(d + 1, 3)
            logits = Xb @ W
            logits -= np.max(logits, axis=1, keepdims=True)
            ex = np.exp(logits)
            P = ex / np.sum(ex, axis=1, keepdims=True)

            ll = -np.mean(np.sum(Y_oh * np.log(np.clip(P, 1e-7, 1.0)), axis=1))
            cp1, cp2 = P[:, 0], P[:, 0] + P[:, 1]
            rps = 0.5 * np.mean((cp1 - C_y1) ** 2 + (cp2 - C_y2) ** 2)
            pen = 0.5 * reg * float(np.sum(W[:-1] ** 2))
            loss = float(ll + 2.0 * rps + pen)

            g_ll = (P - Y_oh) / n
            d_cp1, d_cp2 = (cp1 - C_y1) / n, (cp2 - C_y2) / n
            dP_rps = np.stack([d_cp1 + d_cp2, d_cp2, np.zeros_like(d_cp1)], axis=1)
            g_rps = P * (dP_rps - np.sum(P * dP_rps, axis=1, keepdims=True))
            gW = Xb.T @ (g_ll + 2.0 * g_rps)
            gW[:-1] += reg * W[:-1]
            return loss, gW.ravel()

        res = minimize(loss_and_grad, np.zeros((d + 1) * 3), method="L-BFGS-B", jac=True, options={"maxiter": 100})
        self.W = res.x.reshape(d + 1, 3)
        self.backend = "numpy-rps-softmax"
        self.fitted = True
        return self

    def predict_proba(self, x: np.ndarray) -> Optional[np.ndarray]:
        if not self.fitted or self.mu_x is None or self.sd_x is None:
            return None
        xs = ((np.asarray(x, dtype=np.float64) - self.mu_x) / self.sd_x).reshape(1, -1)
        if self.backend == "lightgbm" and self.model is not None:
            return safe_prob3(self.model.predict_proba(xs)[0])
        if self.W is not None:
            xb = np.hstack([xs, np.ones((1, 1), dtype=np.float64)])
            logits = (xb @ self.W)[0]
            logits -= np.max(logits)
            ex = np.exp(logits)
            return safe_prob3(ex / np.sum(ex))
        return None


# =============================================================================
# L3: Shin (1993) 去水 + 信息不对称门控
# =============================================================================

def shin_devig(odds: List[float]) -> Optional[Tuple[np.ndarray, float, float]]:
    if not odds or len(odds) < 3:
        return None
    arr = np.array([float(x) for x in odds[:3]], dtype=np.float64)
    if np.any(arr <= 1.01) or np.any(~np.isfinite(arr)):
        return None
    inv = 1.0 / arr
    s = float(np.sum(inv))
    if s <= 1.0001:
        return safe_prob3(inv), round(100.0 / s, 2), 0.0

    def shin_probs(z: float) -> np.ndarray:
        return (np.sqrt(z * z + 4.0 * (1.0 - z) * (inv * inv) / s) - z) / (2.0 * (1.0 - z))

    try:
        z_hat = brentq(lambda z: float(np.sum(shin_probs(z)) - 1.0), 1e-6, 0.45, xtol=1e-7)
        probs = safe_prob3(shin_probs(z_hat))
    except Exception:
        z_hat = 0.0
        probs = safe_prob3(inv)
    return probs, round(100.0 / s, 2), round(float(z_hat), 4)


def information_asymmetry_gate(
    p_model: np.ndarray,
    p_intl: Optional[np.ndarray],
    p_jc: Optional[np.ndarray],
    p_jc_init: Optional[np.ndarray],
    epistemic_u: float,
) -> Tuple[np.ndarray, Dict[str, Any]]:
    p_m = safe_prob3(p_model)
    if p_intl is not None and p_jc is not None:
        p_mkt = safe_prob3(0.72 * p_intl + 0.28 * p_jc)
        mkt_src = "intl+jc"
    elif p_intl is not None:
        p_mkt = safe_prob3(p_intl)
        mkt_src = "intl"
    elif p_jc is not None:
        p_mkt = safe_prob3(p_jc)
        mkt_src = "jc"
    else:
        return p_m, {"used_market": False, "w_mkt": 0.0, "signal": "纯模型推理（无盘口）"}

    steam_vec = (p_jc - p_jc_init) if (p_jc is not None and p_jc_init is not None) else np.zeros(3)
    max_steam = float(np.max(np.abs(steam_vec)))
    soft_skew = float(np.max(np.abs(p_jc - p_intl))) if (p_intl is not None and p_jc is not None) else 0.0
    kl = float(np.sum(p_m * np.log(np.clip(p_m / p_mkt, 1e-6, 1e6))))

    base_w = 0.52 if mkt_src.startswith("intl") else 0.42
    w_mkt = float(np.clip(base_w + 0.28 * epistemic_u + 1.2 * min(max_steam, 0.12) - 0.6 * min(soft_skew, 0.08), 0.18, 0.82))
    p_final = safe_prob3(np.power(p_m, 1.0 - w_mkt) * np.power(p_mkt, w_mkt))

    edge_vec = p_m - p_mkt
    best_idx = int(np.argmax(edge_vec))
    best_edge = float(edge_vec[best_idx])
    labels = ["主胜", "平局", "客胜"]

    if max_steam >= 0.045 and epistemic_u >= 0.45:
        signal = f"内幕/突发异动预警（盘口变动 {max_steam*100:.1f}pp，市场权重已升至 {w_mkt*100:.0f}%）"
    elif best_edge >= 0.065 and epistemic_u <= 0.45:
        signal = f"价值机会：{labels[best_idx]}（模型高于市场 +{best_edge*100:.1f}pp，低不确定性）"
    elif soft_skew >= 0.04:
        signal = f"大众盘情绪溢价（国际盘与竞彩偏离 {soft_skew*100:.1f}pp）"
    else:
        signal = "模型与市场共识吻合"

    return p_final, {
        "used_market": True,
        "market_source": mkt_src,
        "w_mkt": round(w_mkt, 3),
        "kl_divergence": round(kl, 4),
        "max_steam_pp": round(max_steam * 100, 2),
        "soft_skew_pp": round(soft_skew * 100, 2),
        "market_probs": [round(float(x) * 100, 1) for x in p_mkt],
        "signal": signal,
    }


# =============================================================================
# L4: Game-State Hawkes 动态模拟 + 认知不确定性收缩 + 矩阵一致对齐
# =============================================================================

class GameStateHawkesSimulator:
    def __init__(self, n_sims: int = 3000, seed: int = 2026) -> None:
        self.n_sims = n_sims
        self.seed = seed
        self.steps = 18
        raw_t = np.array([
            0.82, 0.90, 0.94, 0.96, 0.98, 1.00, 1.02, 1.05, 1.12,
            0.96, 1.02, 1.06, 1.08, 1.10, 1.14, 1.18, 1.24, 1.43,
        ], dtype=np.float64)
        self.time_weights = raw_t / float(np.sum(raw_t))

    def simulate_matrix(
        self, lh: float, la: float, seed_offset: int = 0,
        lead_conservatism_h: float = 0.14, lead_conservatism_a: float = 0.14,
        hawkes_eta: float = 0.22, hawkes_decay: float = 0.55,
    ) -> np.ndarray:
        rng = np.random.default_rng(self.seed + seed_offset)
        N = self.n_sims
        gh = np.zeros(N, dtype=np.int32)
        ga = np.zeros(N, dtype=np.int32)
        ex_h = np.zeros(N, dtype=np.float64)
        ex_a = np.zeros(N, dtype=np.float64)

        for s in range(self.steps):
            tw = self.time_weights[s]
            late_factor = 1.0 + (0.65 if s >= 13 else (0.25 if s >= 9 else 0.0))
            diff = gh - ga
            mult_h = np.ones(N, dtype=np.float64)
            mult_a = np.ones(N, dtype=np.float64)

            h_lead = diff > 0
            if np.any(h_lead):
                mult_h[h_lead] *= (1.0 - lead_conservatism_h * 0.55 * late_factor)
                mult_a[h_lead] *= (1.0 + 0.12 * late_factor)

            a_lead = diff < 0
            if np.any(a_lead):
                mult_a[a_lead] *= (1.0 - lead_conservatism_a * 0.55 * late_factor)
                mult_h[a_lead] *= (1.0 + 0.12 * late_factor)

            dh = rng.poisson(np.clip(lh * tw * mult_h * (1.0 + ex_h), 1e-5, 1.5))
            da = rng.poisson(np.clip(la * tw * mult_a * (1.0 + ex_a), 1e-5, 1.5))
            gh += dh
            ga += da
            ex_h = ex_h * hawkes_decay + hawkes_eta * (dh + 0.6 * da)
            ex_a = ex_a * hawkes_decay + hawkes_eta * (da + 0.6 * dh)

        mat = np.zeros((MAX_GOALS + 1, MAX_GOALS + 1), dtype=np.float64)
        np.add.at(mat, (np.clip(gh, 0, MAX_GOALS), np.clip(ga, 0, MAX_GOALS)), 1.0)
        return mat / float(N)


def uncertainty_shrink(probs: np.ndarray, epistemic_u: float, prior: Optional[np.ndarray] = None) -> Tuple[np.ndarray, float]:
    p = safe_prob3(probs)
    if prior is None:
        prior = np.array([0.44, 0.26, 0.30], dtype=np.float64)
    alpha = float(np.clip(0.32 * (epistemic_u ** 1.3), 0.02, 0.36))
    p_shrunk = safe_prob3((1.0 - alpha) * p + alpha * prior)
    ci_pp = round(2.0 + 8.5 * epistemic_u, 1)
    return p_shrunk, ci_pp


def align_matrix_to_1x2(mat: np.ndarray, target_1x2: np.ndarray) -> np.ndarray:
    M = np.maximum(mat.astype(np.float64), 1e-12)
    M /= float(M.sum())
    t = safe_prob3(target_1x2)
    grid_i, grid_j = np.indices(M.shape)
    out = M.copy()
    for mask, target_p in [(grid_i > grid_j, t[0]), (grid_i == grid_j, t[1]), (grid_i < grid_j, t[2])]:
        cur = float(M[mask].sum())
        if cur > 1e-12:
            out[mask] = M[mask] * (target_p / cur)
    return out / float(out.sum())


def derive_all_markets_from_matrix(mat: np.ndarray, rq: Optional[float] = None) -> Dict[str, Any]:
    grid_i, grid_j = np.indices(mat.shape)
    hw = float(mat[grid_i > grid_j].sum())
    dr = float(mat[grid_i == grid_j].sum())
    aw = float(mat[grid_i < grid_j].sum())
    o25 = float(mat[(grid_i + grid_j) > 2.5].sum())
    btts = float(mat[(grid_i > 0) & (grid_j > 0)].sum())
    scores = sorted(
        [(f"{i}:{j}", round(float(mat[i, j]) * 100, 2)) for i in range(MAX_GOALS + 1) for j in range(MAX_GOALS + 1)],
        key=lambda x: -x[1],
    )
    rq_out = None
    if rq is not None:
        rqv = float(rq)
        diff = (grid_i + rqv) - grid_j
        rq_out = {
            "line": rqv,
            "hw": round(float(mat[diff > 0].sum()) * 100, 1),
            "dr": round(float(mat[diff == 0].sum()) * 100, 1),
            "aw": round(float(mat[diff < 0].sum()) * 100, 1),
        }
    return {
        "probs": [round(hw * 100, 1), round(dr * 100, 1), round(aw * 100, 1)],
        "ou25": round(o25 * 100, 1),
        "btts": round(btts * 100, 1),
        "topScores": scores[:5],
        "rq": rq_out,
    }


# =============================================================================
# 完整引擎封装：AETHERFootEngine
# =============================================================================

class AETHERFootEngine:
    def __init__(self, repo_dir: str | Path) -> None:
        self.repo = Path(repo_dir)
        self.aliases = TeamAliasResolver()
        self.alias_pairs = self.aliases.load_from_repo(self.repo)
        self.dc = HierarchicalDixonColesMLE(xi_days=120.0, l2_reg=2.0)
        self.glicko = DynamicGlicko2Engine()
        self.tactics = TacticalArchetypeEngine()
        self.tabular = TabularResidualLearner()
        self.hawkes = GameStateHawkesSimulator(n_sims=3000)

        self.elo_map: Dict[str, float] = {}
        self.player_elo_map: Dict[str, float] = {}
        self.intl_odds_map: Dict[Tuple[str, str], List[float]] = {}
        self.jc_init: Dict[str, Any] = {}
        self.team_recent_residuals: Dict[str, List[float]] = defaultdict(list)
        self.team_last_ts: Dict[str, float] = {}
        self.intel_mod_map: Dict[str, Dict[str, Any]] = {}
        self.fpl_mod_map: Dict[str, Dict[str, Any]] = {}
        self.meta_weights = {"dc_hawkes": 0.45, "glicko": 0.35, "tabular": 0.20}

    def _load_json(self, rel: str) -> Any:
        p = self.repo / rel
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return None

    def load_auxiliary_caches(self) -> None:
        ej = self._load_json("elo_cache.json")
        if isinstance(ej, dict):
            for k, v in (ej.get("ratings") or ej.get("teams") or {}).items():
                val = v.get("elo") if isinstance(v, dict) else v
                if val is not None:
                    self.elo_map[self.aliases.canonical(k)] = float(val)
        self.glicko.seed_from_elo(self.elo_map)

        pj = self._load_json("playerelo_cache.json")
        if isinstance(pj, dict):
            for k, v in (pj.get("teams") or {}).items():
                if isinstance(v, dict):
                    val = v.get("avg_elo") or v.get("elo") or v.get("rating")
                    if val is not None:
                        self.player_elo_map[self.aliases.canonical(k)] = float(val)

        ij = self._load_json("intl_odds_cache.json")
        if isinstance(ij, dict):
            for m in (ij.get("matches") or []):
                od = m.get("odds")
                if isinstance(od, list) and len(od) >= 3:
                    kh = self.aliases.canonical(m.get("home"))
                    ka = self.aliases.canonical(m.get("away"))
                    if kh and ka:
                        self.intl_odds_map[(kh, ka)] = [float(x) for x in od[:3]]

        ji = self._load_json("jc_odds_init.json")
        if isinstance(ji, dict):
            self.jc_init = ji.get("byCode") or {}

        # 5. intel.json 伤停/士气修正
        intel_j = self._load_json("intel.json")
        if isinstance(intel_j, dict):
            for tname, info in (intel_j.get("teams") or {}).items():
                if not isinstance(info, dict):
                    continue
                im = info.get("impactModifier") or {}
                att = float(im.get("attack") or 0.0)
                dfn = float(im.get("defense") or 0.0)
                morale = bool(im.get("moraleAlert"))
                if abs(att) > 1e-4 or abs(dfn) > 1e-4 or morale:
                    k = self.aliases.canonical(tname)
                    if k:
                        self.intel_mod_map[k] = {
                            "attack": float(np.clip(att, -0.22, 0.12)),
                            "defense": float(np.clip(dfn, -0.22, 0.12)),
                            "morale_alert": morale,
                        }

        # 6. fpl_cache.json 英超球员级伤停（按位置与出战概率加权）
        fpl_j = self._load_json("fpl_cache.json")
        if isinstance(fpl_j, dict):
            for tname, info in (fpl_j.get("teams") or {}).items():
                if not isinstance(info, dict):
                    continue
                flags = info.get("flags") or []
                att_pen, def_pen, key_out = 0.0, 0.0, 0
                for fl in flags:
                    status = str(fl.get("status") or "")
                    note = str(fl.get("note") or "").lower()
                    if "free agent" in note or "departed" in note or "loan" in note:
                        continue
                    chance = fl.get("chance")
                    miss_p = 1.0 if chance is None else float(np.clip((100.0 - float(chance)) / 100.0, 0.0, 1.0))
                    if miss_p < 0.25:
                        continue
                    pos = str(fl.get("pos") or "").upper()
                    if pos in ("F", "FWD"):
                        att_pen += 0.045 * miss_p
                    elif pos in ("M", "MID"):
                        att_pen += 0.030 * miss_p
                        def_pen += 0.015 * miss_p
                    elif pos in ("D", "DEF", "G", "GK"):
                        def_pen += 0.040 * miss_p
                    if miss_p >= 0.75:
                        key_out += 1
                if att_pen > 0 or def_pen > 0:
                    k = self.aliases.canonical(tname)
                    if k:
                        self.fpl_mod_map[k] = {
                            "attack": -float(min(0.14, att_pen)),
                            "defense": -float(min(0.14, def_pen)),
                            "key_out": key_out,
                        }

        # 7. 若已存在 Walk-Forward 寻优通过门槛的元权重，自动加载
        mw_j = self._load_json("aether_meta_weights.json")
        if isinstance(mw_j, dict) and isinstance(mw_j.get("weights"), dict):
            w = mw_j["weights"]
            if all(k in w for k in ("dc_hawkes", "glicko", "tabular")):
                s = sum(float(w[k]) for k in ("dc_hawkes", "glicko", "tabular"))
                if s > 0:
                    self.meta_weights = {k: float(w[k]) / s for k in ("dc_hawkes", "glicko", "tabular")}

    def _availability_modifier(self, team_k: str) -> Tuple[float, float, float, str]:
        """融合 intel.json 与 fpl_cache.json 伤停修正（防重复计分），返回 (att_mult, def_mult, u_bump, note)"""
        im = self.intel_mod_map.get(team_k)
        fm = self.fpl_mod_map.get(team_k)
        if not im and not fm:
            return 1.0, 1.0, 0.0, ""
        # 同队同时命中 intel 和 fpl 时取较大影响并温和融合，避免双倍扣分
        att_i = im["attack"] if im else 0.0
        def_i = im["defense"] if im else 0.0
        att_f = fm["attack"] if fm else 0.0
        def_f = fm["defense"] if fm else 0.0
        att_d = float(np.clip(min(att_i, att_f) + 0.25 * max(att_i, att_f) if (im and fm) else (att_i + att_f), -0.22, 0.10))
        def_d = float(np.clip(min(def_i, def_f) + 0.25 * max(def_i, def_f) if (im and fm) else (def_i + def_f), -0.22, 0.10))
        # 防守受损 (def_d < 0) 会增加对手期望进球 (1 - def_d)
        att_mult = 1.0 + att_d
        opp_boost = 1.0 - def_d
        u_bump = min(0.10, 0.35 * (abs(att_d) + abs(def_d)))
        srcs = "+".join([s for s, ok in [("Intel", bool(im)), ("FPL", bool(fm))] if ok])
        note = f"{srcs}(攻{att_d*100:+.0f}%/守{def_d*100:+.0f}%)"
        return att_mult, opp_boost, u_bump, note

    def load_historical_matches(self) -> List[MatchRecord]:
        records: List[MatchRecord] = []
        seen = set()

        fd = self._load_json("football_data_cache.json")
        if isinstance(fd, dict):
            for lid, lg in (fd.get("leagues") or {}).items():
                lg_name = str(lg.get("name") or lid)
                for m in (lg.get("recent") or []):
                    if m.get("hg") is None or m.get("ag") is None:
                        continue
                    kh = self.aliases.canonical(m.get("home"))
                    ka = self.aliases.canonical(m.get("away"))
                    ts = parse_date_ts(m.get("date"))
                    sig = (kh, ka, int(m["hg"]), int(m["ag"]))
                    if kh and ka and sig not in seen:
                        seen.add(sig)
                        records.append(MatchRecord(ts, lg_name, kh, ka, int(m["hg"]), int(m["ag"])))

        pl = self._load_json("predictions_log.json")
        if isinstance(pl, dict):
            for e in (pl.get("entries") or []):
                if not e.get("scored") or not e.get("actualScore"):
                    continue
                parts = str(e["actualScore"]).split(":")
                if len(parts) != 2:
                    continue
                try:
                    hg, ag = int(parts[0]), int(parts[1])
                except ValueError:
                    continue
                kh = self.aliases.canonical(e.get("home"))
                ka = self.aliases.canonical(e.get("away"))
                ts = parse_date_ts(e.get("salesDate") or e.get("kickoff"))
                sig = (kh, ka, hg, ag)
                if kh and ka and sig not in seen:
                    seen.add(sig)
                    records.append(MatchRecord(ts, str(e.get("league") or "GLOBAL"), kh, ka, hg, ag))

        records.sort(key=lambda r: r.date_ts)
        return records

    def _build_feature_vector(
        self, home_k: str, away_k: str, now_ts: float,
        lh: float, la: float, glicko_diff: float, epistemic_u: float,
        tac_dh: float, tac_da: float, steam: float = 0.0,
    ) -> np.ndarray:
        rev_h = float(np.mean(self.team_recent_residuals[home_k][-5:])) if self.team_recent_residuals[home_k] else 0.0
        rev_a = float(np.mean(self.team_recent_residuals[away_k][-5:])) if self.team_recent_residuals[away_k] else 0.0
        rh_days = min(14.0, (now_ts - self.team_last_ts[home_k]) / 86400.0) if (now_ts > 0 and home_k in self.team_last_ts) else 6.0
        ra_days = min(14.0, (now_ts - self.team_last_ts[away_k]) / 86400.0) if (now_ts > 0 and away_k in self.team_last_ts) else 6.0
        rest_diff = float(np.clip((rh_days - ra_days) / 7.0, -1.0, 1.0))
        pe_h = self.player_elo_map.get(home_k, 0.0)
        pe_a = self.player_elo_map.get(away_k, 0.0)
        pe_diff = ((pe_h - pe_a) / 200.0) if (pe_h > 0 and pe_a > 0) else 0.0

        return np.array([
            math.log(max(0.15, lh) / max(0.15, la)),
            glicko_diff / 400.0,
            epistemic_u,
            math.log(tac_dh / tac_da),
            np.clip(rev_h, -2.0, 2.0),
            np.clip(rev_a, -2.0, 2.0),
            rest_diff,
            pe_diff,
            steam,
        ], dtype=np.float64)

    def fit_full(self, matches: List[MatchRecord]) -> None:
        if not matches:
            return
        self.dc.fit(matches)
        X_rows, y_rows = [], []
        for idx, m in enumerate(matches):
            lh, la, _ = self.dc.predict_lambdas(m.home, m.away, m.league)
            _, g_diff, epi_u = self.glicko.predict_probs_and_uncertainty(m.home, m.away, m.date_ts)
            tac_dh, tac_da, _ = self.tactics.matchup_adjustment(m.home, m.away)
            if idx >= 40:
                X_rows.append(self._build_feature_vector(m.home, m.away, m.date_ts, lh, la, g_diff, epi_u, tac_dh, tac_da))
                y_rows.append(outcome_from_score(m.hg, m.ag))
            self.glicko.update(m.home, m.away, m.hg, m.ag, m.date_ts)
            self.tactics.add_match(m.home, m.away, m.hg, m.ag)
            self.team_recent_residuals[m.home].append(m.hg - lh)
            self.team_recent_residuals[m.away].append(m.ag - la)
            self.team_last_ts[m.home] = m.date_ts
            self.team_last_ts[m.away] = m.date_ts
        if len(X_rows) >= 60:
            self.tabular.fit(np.vstack(X_rows), np.array(y_rows, dtype=np.int32))

    def predict_match(
        self, home: str, away: str, league: str = "", kickoff_ts: float = 0.0,
        rq: Optional[float] = None, jc_spf: Optional[List[float]] = None,
        jc_init_spf: Optional[List[float]] = None, intl_spf: Optional[List[float]] = None,
        use_hawkes: bool = True, use_availability: bool = True,
    ) -> Dict[str, Any]:
        hk = self.aliases.canonical(home)
        ak = self.aliases.canonical(away)
        if intl_spf is None:
            intl_spf = self.intl_odds_map.get((hk, ak))

        lh_dc, la_dc, dc_conf = self.dc.predict_lambdas(hk, ak, league)
        p_glicko, g_diff, epi_u_glicko = self.glicko.predict_probs_and_uncertainty(hk, ak, kickoff_ts)
        epistemic_u = float(np.clip(0.55 * epi_u_glicko + 0.45 * (1.0 - dc_conf), 0.10, 0.95))

        tac_dh, tac_da, tac_info = self.tactics.matchup_adjustment(hk, ak)
        avail_info = {"applied": False, "home": "", "away": ""}
        av_h_att, av_h_opp, av_h_u, av_h_note = (1.0, 1.0, 0.0, "")
        av_a_att, av_a_opp, av_a_u, av_a_note = (1.0, 1.0, 0.0, "")
        if use_availability:
            av_h_att, av_h_opp, av_h_u, av_h_note = self._availability_modifier(hk)
            av_a_att, av_a_opp, av_a_u, av_a_note = self._availability_modifier(ak)
            if av_h_note or av_a_note:
                avail_info = {"applied": True, "home": av_h_note, "away": av_a_note}
                epistemic_u = float(np.clip(epistemic_u + av_h_u + av_a_u, 0.10, 0.96))
        lh = float(np.clip(lh_dc * tac_dh * av_h_att * av_a_opp, 0.30, 3.60))
        la = float(np.clip(la_dc * tac_da * av_a_att * av_h_opp, 0.25, 3.40))

        mat_ana = build_com_dc_matrix(lh, la, rho=self.dc.rho, nu=1.02)
        if use_hawkes:
            seed_off = abs(hash((hk, ak))) % 100000
            mat_hwk = self.hawkes.simulate_matrix(lh, la, seed_offset=seed_off)
            mat_base = 0.55 * mat_ana + 0.45 * mat_hwk
        else:
            mat_base = mat_ana

        grid_i, grid_j = np.indices(mat_base.shape)
        p_dc_hwk = safe_prob3([
            float(mat_base[grid_i > grid_j].sum()),
            float(mat_base[grid_i == grid_j].sum()),
            float(mat_base[grid_i < grid_j].sum()),
        ])

        intl_res = shin_devig(intl_spf) if intl_spf else None
        jc_res = shin_devig(jc_spf) if jc_spf else None
        jc_init_res = shin_devig(jc_init_spf) if jc_init_spf else None
        p_intl = intl_res[0] if intl_res else None
        p_jc = jc_res[0] if jc_res else None
        p_jc_init = jc_init_res[0] if jc_init_res else None
        steam_val = float(np.max(np.abs(p_jc - p_jc_init))) if (p_jc is not None and p_jc_init is not None) else 0.0

        fv = self._build_feature_vector(hk, ak, kickoff_ts, lh, la, g_diff, epistemic_u, tac_dh, tac_da, steam_val)
        p_tab = self.tabular.predict_proba(fv)

        if p_tab is not None:
            w1, w2, w3 = self.meta_weights["dc_hawkes"], self.meta_weights["glicko"], self.meta_weights["tabular"]
            p_stat = safe_prob3(w1 * p_dc_hwk + w2 * p_glicko + w3 * p_tab)
        else:
            p_stat = safe_prob3(0.55 * p_dc_hwk + 0.45 * p_glicko)

        models_stack = [p_dc_hwk, p_glicko] + ([p_tab] if p_tab is not None else [])
        disagree = float(np.mean(np.std(np.vstack(models_stack), axis=0)))
        epistemic_u = float(np.clip(epistemic_u + 1.8 * disagree, 0.10, 0.98))

        p_gated, gate_info = information_asymmetry_gate(p_stat, p_intl, p_jc, p_jc_init, epistemic_u)
        p_final, ci_pp = uncertainty_shrink(p_gated, epistemic_u)
        mat_coherent = align_matrix_to_1x2(mat_base, p_final)
        markets = derive_all_markets_from_matrix(mat_coherent, rq=rq)

        kelly_hint = None
        if jc_spf and len(jc_spf) >= 3:
            labels = ["主胜", "平局", "客胜"]
            best_k = (0.0, "")
            for idx in range(3):
                od = float(jc_spf[idx])
                if od > 1.05:
                    f_star = (p_final[idx] * od - 1.0) / (od - 1.0)
                    f_adj = max(0.0, 0.25 * (1.0 - epistemic_u) * f_star)
                    if f_adj > best_k[0]:
                        best_k = (f_adj, labels[idx])
            if best_k[0] >= 0.005:
                kelly_hint = {"pick": best_k[1], "stake_pct": round(min(best_k[0] * 100, 5.0), 2)}

        conf_level = "高置信" if (epistemic_u <= 0.35 and float(np.max(p_final)) >= 0.56) else (
            "中置信" if epistemic_u <= 0.60 else "高不确定/谨慎"
        )

        return {
            "home": home,
            "away": away,
            "league": league,
            "lamH": round(lh, 3),
            "lamA": round(la, 3),
            **markets,
            "uncertainty": {
                "epistemic_index": round(epistemic_u, 3),
                "ci_half_pp": ci_pp,
                "confidence_label": conf_level,
            },
            "submodels": {
                "dc_hawkes": [round(float(x) * 100, 1) for x in p_dc_hwk],
                "glicko2": [round(float(x) * 100, 1) for x in p_glicko],
                "tabular": [round(float(x) * 100, 1) for x in p_tab] if p_tab is not None else None,
                "tabular_backend": self.tabular.backend,
            },
            "tactics": tac_info,
            "availability": avail_info,
            "market_gate": gate_info,
            "kelly": kelly_hint,
        }


# =============================================================================
# L5: 严格跨日去重 Walk-Forward 影子赛马场回测
# =============================================================================

def run_walk_forward_backtest(repo_dir: str | Path, out_report: Optional[str | Path] = None) -> Dict[str, Any]:
    t0 = time.time()
    repo = Path(repo_dir)
    eng = AETHERFootEngine(repo)
    eng.load_auxiliary_caches()

    pl = json.loads((repo / "predictions_log.json").read_text(encoding="utf-8"))
    scored = []
    for e in (pl.get("entries") or []):
        if not e.get("scored") or not e.get("actualScore"):
            continue
        parts = str(e["actualScore"]).split(":")
        probs = e.get("probs") or []
        if len(parts) != 2 or len(probs) != 3:
            continue
        try:
            hg, ag = int(parts[0]), int(parts[1])
            legacy_p = safe_prob3([float(x) for x in probs])
        except Exception:
            continue
        ts = parse_date_ts(e.get("salesDate") or e.get("kickoff"))
        scored.append((ts, e, hg, ag, legacy_p))

    scored.sort(key=lambda x: x[0])
    dedup_scored, seen_sig = [], set()
    for item in scored:
        _, e_i, hg_i, ag_i, _ = item
        sig = (eng.aliases.canonical(e_i.get("home")), eng.aliases.canonical(e_i.get("away")), hg_i, ag_i)
        if sig not in seen_sig:
            seen_sig.add(sig)
            dedup_scored.append(item)
    scored = dedup_scored

    fd_records = []
    fd = eng._load_json("football_data_cache.json")
    if isinstance(fd, dict):
        for lid, lg in (fd.get("leagues") or {}).items():
            for m in (lg.get("recent") or []):
                if m.get("hg") is None or m.get("ag") is None:
                    continue
                fd_records.append(MatchRecord(
                    parse_date_ts(m.get("date")),
                    str(lg.get("name") or lid),
                    eng.aliases.canonical(m.get("home")),
                    eng.aliases.canonical(m.get("away")),
                    int(m["hg"]), int(m["ag"]),
                ))
    fd_records.sort(key=lambda r: r.date_ts)

    outcomes, p_legacy_all, p_dc_all, p_gl_all, p_tab_all, p_aether_all = [], [], [], [], [], []
    seen_matches: List[MatchRecord] = []
    fd_ptr = 0
    X_walk, y_walk = [], []

    by_day = defaultdict(list)
    for item in scored:
        by_day[item[0]].append(item)

    day_count = 0
    for day_ts in sorted(by_day.keys()):
        while fd_ptr < len(fd_records) and fd_records[fd_ptr].date_ts < day_ts:
            rm = fd_records[fd_ptr]
            seen_matches.append(rm)
            eng.glicko.update(rm.home, rm.away, rm.hg, rm.ag, rm.date_ts)
            eng.tactics.add_match(rm.home, rm.away, rm.hg, rm.ag)
            fd_ptr += 1

        if len(seen_matches) >= 30 and (day_count % 2 == 0 or not eng.dc.fitted):
            eng.dc.fit(seen_matches, ref_ts=day_ts)
        if len(X_walk) >= 70 and day_count % 2 == 0:
            eng.tabular.fit(np.vstack(X_walk), np.array(y_walk, dtype=np.int32))
        day_count += 1

        day_updates = []
        for ts, e, hg, ag, legacy_p in by_day[day_ts]:
            home, away, league = str(e.get("home") or ""), str(e.get("away") or ""), str(e.get("league") or "GLOBAL")
            # 回测时不读取今日 intl_odds_cache（避免未来盘口干扰历史）
            pred = eng.predict_match(home, away, league=league, kickoff_ts=ts, intl_spf=[], use_hawkes=False, use_availability=False)
            y = outcome_from_score(hg, ag)
            outcomes.append(y)
            p_legacy_all.append(legacy_p)
            p_dc_all.append(safe_prob3(pred["submodels"]["dc_hawkes"]))
            p_gl_all.append(safe_prob3(pred["submodels"]["glicko2"]))
            pt_raw = pred["submodels"].get("tabular")
            p_tab_all.append(safe_prob3(pt_raw) if pt_raw is not None else safe_prob3(0.55 * safe_prob3(pred["submodels"]["dc_hawkes"]) + 0.45 * safe_prob3(pred["submodels"]["glicko2"])))
            p_aether_all.append(safe_prob3(pred["probs"]))

            hk, ak = eng.aliases.canonical(home), eng.aliases.canonical(away)
            lh_dc, la_dc, _ = eng.dc.predict_lambdas(hk, ak, league)
            _, g_diff, epi_u = eng.glicko.predict_probs_and_uncertainty(hk, ak, ts)
            tdh, tda, _ = eng.tactics.matchup_adjustment(hk, ak)
            fv = eng._build_feature_vector(hk, ak, ts, lh_dc, la_dc, g_diff, epi_u, tdh, tda)
            day_updates.append((ts, league, hk, ak, hg, ag, y, lh_dc, la_dc, fv))

        for ts, league, hk, ak, hg, ag, y, lh_dc, la_dc, fv in day_updates:
            X_walk.append(fv)
            y_walk.append(y)
            seen_matches.append(MatchRecord(ts, league, hk, ak, hg, ag))
            eng.glicko.update(hk, ak, hg, ag, ts)
            eng.tactics.add_match(hk, ak, hg, ag)
            eng.team_recent_residuals[hk].append(hg - lh_dc)
            eng.team_recent_residuals[ak].append(ag - la_dc)
            eng.team_last_ts[hk] = ts
            eng.team_last_ts[ak] = ts

    report = {
        "model": "AETHER-Foot v1.1",
        "evaluated_at": datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST"),
        "elapsed_sec": round(time.time() - t0, 2),
        "alias_pairs_loaded": eng.alias_pairs,
        "tabular_backend": eng.tabular.backend,
        "arena": {
            "1_legacy_current": evaluate_predictions(p_legacy_all, outcomes),
            "2_aether_dc_mle": evaluate_predictions(p_dc_all, outcomes),
            "3_aether_glicko2": evaluate_predictions(p_gl_all, outcomes),
            "4_aether_foot_full": evaluate_predictions(p_aether_all, outcomes),
        },
    }
    # Walk-Forward 元权重自动寻优（SLSQP 在单纯形上联合最小化样本外 RPS + 0.25*Brier + 先验正则）
    opt_info = {"updated": False, "reason": "样本不足 (<100)"}
    if len(outcomes) >= 100:
        P1 = np.vstack(p_dc_all)
        P2 = np.vstack(p_gl_all)
        P3 = np.vstack(p_tab_all)
        Y_arr = np.array(outcomes, dtype=np.int32)
        Y_oh = np.eye(3, dtype=np.float64)[Y_arr]
        Cy1, Cy2 = Y_oh[:, 0], Y_oh[:, 0] + Y_oh[:, 1]
        w_prior = np.array([0.45, 0.35, 0.20], dtype=np.float64)

        def eval_w(w: np.ndarray) -> Tuple[float, float]:
            Pm = w[0] * P1 + w[1] * P2 + w[2] * P3
            cp1, cp2 = Pm[:, 0], Pm[:, 0] + Pm[:, 1]
            rps_v = float(0.5 * np.mean((cp1 - Cy1) ** 2 + (cp2 - Cy2) ** 2))
            brier_v = float(np.mean(np.sum((Pm - Y_oh) ** 2, axis=1)))
            return rps_v, brier_v

        base_rps, base_brier = eval_w(w_prior)

        def obj_w(w: np.ndarray) -> float:
            r, b = eval_w(w)
            return r + 0.25 * b + 0.015 * float(np.sum((w - w_prior) ** 2))

        res_w = minimize(
            obj_w,
            w_prior,
            method="SLSQP",
            bounds=[(0.10, 0.75), (0.10, 0.75), (0.05, 0.50)],
            constraints=[{"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}],
        )
        w_opt = res_w.x / float(np.sum(res_w.x))
        opt_rps, opt_brier = eval_w(w_opt)
        rps_gain = base_rps - opt_rps
        brier_gain = base_brier - opt_brier
        improved = (rps_gain >= 0.0005) and (brier_gain >= 0.001)
        opt_info = {
            "updated": bool(improved),
            "samples": len(outcomes),
            "before_weights": {"dc_hawkes": 0.45, "glicko": 0.35, "tabular": 0.20},
            "candidate_weights": {
                "dc_hawkes": round(float(w_opt[0]), 4),
                "glicko": round(float(w_opt[1]), 4),
                "tabular": round(float(w_opt[2]), 4),
            },
            "rps_before": round(base_rps, 4),
            "rps_after": round(opt_rps, 4),
            "brier_before": round(base_brier, 4),
            "brier_after": round(opt_brier, 4),
        }
        if improved:
            mw_payload = {
                "updatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST"),
                "weights": opt_info["candidate_weights"],
                "metrics": opt_info,
            }
            (repo / "aether_meta_weights.json").write_text(json.dumps(mw_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    report["meta_weight_optimization"] = opt_info
    if out_report:
        Path(out_report).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def run_today_predictions(repo_dir: str | Path, out_path: Optional[str | Path] = None) -> Dict[str, Any]:
    repo = Path(repo_dir)
    eng = AETHERFootEngine(repo)
    eng.load_auxiliary_caches()
    hist = eng.load_historical_matches()
    eng.fit_full(hist)

    mj = eng._load_json("matches.json") or {}
    now_ts = time.time()
    results = []
    mkt_matched = 0
    elo_matched = 0

    for bucket, is_bd in [("matches", False), ("beidan", True)]:
        for m in (mj.get(bucket) or []):
            if m.get("score"):
                continue
            home, away = str(m.get("home") or ""), str(m.get("away") or "")
            if not home or not away:
                continue
            code = str(m.get("code") or "")
            league = str(m.get("league") or "")
            rq = m.get("rq")
            jc_spf = m.get("spf") if isinstance(m.get("spf"), list) and len(m.get("spf")) >= 3 else None
            init_rec = eng.jc_init.get(code) or {}
            jc_init_spf = init_rec.get("spf") if isinstance(init_rec.get("spf"), list) else None

            hk, ak = eng.aliases.canonical(home), eng.aliases.canonical(away)
            if hk in eng.elo_map or ak in eng.elo_map:
                elo_matched += 1

            pred = eng.predict_match(
                home=home, away=away, league=league, kickoff_ts=now_ts,
                rq=rq, jc_spf=jc_spf, jc_init_spf=jc_init_spf, use_hawkes=True,
            )
            if pred["market_gate"].get("used_market"):
                mkt_matched += 1
            pred["code"] = code
            pred["pool"] = "beidan" if is_bd else "jingcai"
            pred["salesDate"] = m.get("salesDate") or mj.get("salesDate") or ""
            pred["kickoff"] = m.get("kickoff") or m.get("deadline") or ""
            results.append(pred)

    payload = {
        "model": "AETHER-Foot v1.1",
        "updatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S CST"),
        "historyMatchesTrained": len(hist),
        "aliasPairsLoaded": eng.alias_pairs,
        "dcRho": round(eng.dc.rho, 4),
        "tabularBackend": eng.tabular.backend,
        "count": len(results),
        "eloMatched": elo_matched,
        "marketMatched": mkt_matched,
        "predictions": results,
    }
    if out_path:
        Path(out_path).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="AETHER-Foot v1.1 足球预测引擎")
    parser.add_argument("--repo-dir", default=".", help="football-predictor 仓库根目录")
    parser.add_argument("--backtest", action="store_true", help="运行严格 Walk-Forward 历史回测")
    parser.add_argument("--predict-today", action="store_true", help="为 matches.json 生成今日预测")
    parser.add_argument("--out", default="aether_predictions.json", help="今日预测输出路径")
    parser.add_argument("--report-out", default="aether_arena_report.json", help="回测报告输出路径")
    args = parser.parse_args()

    if not args.backtest and not args.predict_today:
        args.backtest = True
        args.predict_today = True

    if args.backtest:
        rep_file = Path(args.repo_dir) / args.report_out if not os.path.isabs(args.report_out) else Path(args.report_out)
        rep = run_walk_forward_backtest(args.repo_dir, rep_file)
        print(json.dumps(rep, ensure_ascii=False, indent=2))

    if args.predict_today:
        out_file = Path(args.repo_dir) / args.out if not os.path.isabs(args.out) else Path(args.out)
        res = run_today_predictions(args.repo_dir, out_file)
        print(f"\n[AETHER-Foot] 已生成 {res['count']} 场今日预测（Elo命中 {res['eloMatched']}，盘口命中 {res['marketMatched']}）-> {out_file}")
        for p in res["predictions"][:6]:
            u = p["uncertainty"]
            print(
                f"  [{p['pool']}:{p['code']}] {p['home']} vs {p['away']} | "
                f"1X2={p['probs']} (±{u['ci_half_pp']}pp, {u['confidence_label']}) | "
                f"λ=({p['lamH']},{p['lamA']}) | {p['market_gate']['signal']}"
            )


if __name__ == "__main__":
    main()
