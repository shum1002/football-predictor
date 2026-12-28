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
import zlib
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


def parse_date_ts(value: Any) -> float:
    """\u9500\u552E\u65E5\u548C\u65E0\u65F6\u533A\u65F6\u95F4\u6309\u5317\u4EAC\u65F6\u95F4\u89E3\u6790\uFF0C\u517C\u5BB9 UTC ISO\u3001\u79D2\u548C\u6BEB\u79D2\u3002"""
    if not value:
        return 0.0
    try:
        if isinstance(value, (int, float)):
            ts = value / 1000 if value > 1e11 else value
            datetime.fromtimestamp(ts, CST)
            return float(ts) if ts > 0 else 0.0
        s = str(value).strip().replace('/', '-').replace(' CST', '+08:00')
        dt = datetime.fromisoformat(s.replace('Z', '+00:00'))
        return (dt if dt.tzinfo else dt.replace(tzinfo=CST)).timestamp()
    except (TypeError, ValueError, OSError, OverflowError):
        return 0.0


def kickoff_ts(entry, sales_date=None):
    value = entry.get('kickoffISO') or entry.get('kickoff')
    if not re.fullmatch(r'\d{2}-\d{2} \d{2}:\d{2}', str(value)):
        return parse_date_ts(value)
    anchor = parse_date_ts(entry.get('salesDate') or sales_date)
    if not anchor:
        return 0.0
    year = datetime.fromtimestamp(anchor, CST).year
    candidates = [parse_date_ts(f'{y}-{value}') for y in (year - 1, year, year + 1)]
    return min((ts for ts in candidates if ts), key=lambda ts: abs(ts - anchor), default=0.0)


def valid_odds(values):
    if not isinstance(values, (list, tuple)) or len(values) < 3:
        return None
    try:
        triple = [float(v) for v in values[:3]]
    except (TypeError, ValueError):
        return None
    return triple if all(math.isfinite(v) and v > 1.01 for v in triple) else None


def scheduled_fixtures(schedule, now):
    """\u7ADE\u8DB3 score \u662F\u6BD4\u5206\u8D54\u7387\u8868\uFF1B\u5317\u5355\u7EC8\u573A\u6BD4\u5206\u662F\u5B57\u7B26\u4E32\u3002"""
    seen = set()
    for day in [schedule, *(schedule.get('upcomingDays') or [])]:
        for bucket in ('matches', 'beidan'):
            for m in day.get(bucket) or []:
                if not m or not m.get('home') or not m.get('away') or not m.get('code'):
                    continue
                if m.get('score') and not isinstance(m['score'], dict):
                    continue
                sd = m.get('salesDate') or day.get('salesDate') or schedule.get('salesDate')
                ts = kickoff_ts(m, sd)
                key = (sd, bucket, str(m['code']))
                if not sd or ts <= now or key in seen:
                    continue
                seen.add(key)
                yield m, bucket == 'beidan', sd, ts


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
    known_ts: float = 0.0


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

        if HAS_LGBM and n >= 120 and len(np.unique(y)) == 3:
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
                random_state=42, n_jobs=1,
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
            return safe_prob3(self.model.booster_.predict(xs, num_threads=1)[0])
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
    triple = valid_odds(odds)
    if not triple:
        return None
    arr = np.asarray(triple, dtype=np.float64)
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
        signal = f"市场变动（盘口变动 {max_steam*100:.1f}pp，市场权重已升至 {w_mkt*100:.0f}%）"
    elif best_edge >= 0.065 and epistemic_u <= 0.45:
        signal = f"模型分歧：{labels[best_idx]}（模型高于市场 +{best_edge*100:.1f}pp，低不确定性）"
    elif soft_skew >= 0.04:
        signal = f"市场来源分歧（国际盘与竞彩偏离 {soft_skew*100:.1f}pp）"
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
                od = valid_odds(m.get("odds"))
                if isinstance(od, list) and len(od) >= 3:
                    kh = self.aliases.canonical(m.get("home"))
                    ka = self.aliases.canonical(m.get("away"))
                    if kh and ka:
                        self.intl_odds_map[(kh, ka)] = [float(x) for x in od[:3]]

        ji = self._load_json("jc_odds_init.json")
        if isinstance(ji, dict):
            self.jc_init = ji.get("matches") or {}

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

    def scored_log(self):
        # \u6BCF\u4E2A\u5317\u4EAC\u65F6\u95F4\u6BD4\u8D5B\u65E5\u3001\u4E3B\u961F\u3001\u5BA2\u961F\u53EA\u53D6\u6700\u65E9\u7684\u771F\u5B9E\u8D5B\u524D\u8BB0\u5F55\u3002
        # \u7ADE\u8DB3 / \u5317\u5355\u7F16\u53F7\u548C\u505C\u552E\u65F6\u95F4\u4E0D\u540C\uFF0C\u4E0D\u53EF\u5F53\u4F5C\u4E24\u573A\uFF1B\u4E0D\u540C\u65E5\u671F\u7684\u540C\u6BD4\u5206\u91CD\u8D5B\u5FC5\u987B\u4FDD\u7559\u3002
        rows, conflicts = {}, set()
        for e in (self._load_json('predictions_log.json') or {}).get('entries', []):
            when, made = kickoff_ts(e), parse_date_ts(e.get('ts'))
            known = parse_date_ts(e.get('scoredAt'))
            if not e.get('scored') or not 0 < made < when < known <= time.time():
                continue
            # 旧北单同编号跨日批量记作销售日 20:00，未提供独立开球证据的样本保守排除。
            if (e.get('type') == 'beidan' and not e.get('kickoffISO') and
                    e.get('kickoff') == str(e.get('salesDate'))[5:] + ' 20:00'):
                continue
            score = re.fullmatch(r'(\d+):(\d+)', str(e.get('actualScore')))
            home, away = (self.aliases.canonical(e.get(k)) for k in ('home', 'away'))
            if not score or not home or not away or home == away:
                continue
            try:
                p = np.asarray(e.get('probs'), dtype=np.float64)
            except (TypeError, ValueError):
                continue
            if p.shape != (3,) or not np.isfinite(p).all() or np.any(p < 0):
                continue
            if abs(p.sum() - 100) > 0.2 and abs(p.sum() - 1) > 0.002:
                continue
            hg, ag = map(int, score.groups())
            key = (datetime.fromtimestamp(when, CST).date(), home, away)
            old = rows.get(key)
            if old:
                if (old[0].hg, old[0].ag) != (hg, ag):
                    conflicts.add(key)
                if made >= old[1]:
                    continue
            m = MatchRecord(when, e.get('league') or 'GLOBAL', home, away, hg, ag, known_ts=known)
            rows[key] = (m, made, safe_prob3(p))
        # 两种销售渠道可能在午夜两侧标不同的截止时间；同队同序近邻只计一次。
        result, recent = [], {}
        for row in sorted((v for k, v in rows.items() if k not in conflicts), key=lambda v: v[0].date_ts):
            m = row[0]
            k = (m.home, m.away)
            if m.date_ts - recent.get(k, -math.inf) < 6 * 3600:
                continue
            recent[k] = m.date_ts
            result.append(row)
        return result

    def load_historical_matches(self) -> List[MatchRecord]:
        # \u8865\u5145\u6E90\u6CA1\u6709\u65F6\u95F4\u6233\u5B8C\u6574\u7684\u5386\u53F2\u5FEB\u7167\uFF0C\u53EA\u53C2\u4E0E\u5F53\u4E0B\u8BAD\u7EC3\uFF0C\u4E0D\u53C2\u4E0E\u5386\u53F2\u6210\u7EE9\u6BD4\u8F83\u3002
        records = [m for m, _, _ in self.scored_log()]
        seen = defaultdict(list)
        for m in records:
            seen[m.home, m.away].append(m.date_ts)
        fd = self._load_json('football_data_cache.json') or {}
        for lid, lg in (fd.get('leagues') or {}).items():
            for e in lg.get('recent') or []:
                ts = parse_date_ts(e.get('date'))
                home, away = (self.aliases.canonical(e.get(k)) for k in ('home', 'away'))
                if not ts or ts + 172800 > time.time() or not home or not away or home == away:
                    continue
                try:
                    hg, ag = int(e['hg']), int(e['ag'])
                except (KeyError, ValueError, TypeError):
                    continue
                if min(hg, ag) < 0 or any(abs(ts - t) < 36 * 3600 for t in seen[home, away]):
                    continue
                seen[home, away].append(ts)
                records.append(MatchRecord(ts, lg.get('name') or lid, home, away, hg, ag, known_ts=ts + 172800))
        return sorted(records, key=lambda m: m.date_ts)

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

    def fit_full(self, matches: List[MatchRecord], on_day=None) -> None:
        """日初冻结训练数据，先生成所有赛前特征；只有已知赛果才可更新状态。"""
        days = defaultdict(list)
        for m in matches:
            day = datetime.fromtimestamp(m.date_ts, CST).replace(hour=0, minute=0, second=0, microsecond=0)
            days[day.timestamp()].append(m)
        known, pending, X, y = [], [], [], []

        def release(cutoff):
            waiting = []
            for m, lh, la, features in pending:
                if max(m.known_ts, m.date_ts) >= cutoff:
                    waiting.append((m, lh, la, features))
                    continue
                if features is not None:
                    X.append(features)
                    y.append(outcome_from_score(m.hg, m.ag))
                self.glicko.update(m.home, m.away, m.hg, m.ag, m.date_ts)
                self.tactics.add_match(m.home, m.away, m.hg, m.ag)
                for team, delta in ((m.home, m.hg - lh), (m.away, m.ag - la)):
                    self.team_recent_residuals[team].append(delta)
                    self.team_last_ts[team] = max(m.date_ts, self.team_last_ts.get(team, 0.0))
                known.append(m)
            pending[:] = waiting
            self.dc.fit(known, ref_ts=cutoff)
            if len(X) >= 60:
                self.tabular.fit(np.vstack(X), np.array(y, dtype=np.int32))

        for day, group in sorted(days.items()):
            release(day)
            for m in group:
                if on_day:
                    on_day(m, day)
                lh, la, conf = self.dc.predict_lambdas(m.home, m.away, m.league)
                _, diff, unc = self.glicko.predict_probs_and_uncertainty(m.home, m.away, m.date_ts)
                dh, da, _ = self.tactics.matchup_adjustment(m.home, m.away)
                unc = float(np.clip(0.55 * unc + 0.45 * (1.0 - conf), 0.10, 0.95))
                features = self._build_feature_vector(
                    m.home, m.away, m.date_ts, np.clip(lh * dh, .30, 3.60),
                    np.clip(la * da, .25, 3.40), diff, unc, dh, da) if len(known) >= 40 else None
                pending.append((m, lh, la, features))
        if on_day is None:
            release(time.time())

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
            seed_off = zlib.crc32(f"{hk}|{ak}".encode("utf-8")) % 100000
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
        jc_spf = valid_odds(jc_spf)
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

def assess_weights(rows, incumbent=None):
    """早期样本只负责拟合，最近一段完整自然日只负责验收；不在回放中修改生产参数。"""
    out = {"updated": False, "samples": len(rows), "reason": "验证集不足 100 场"}
    if len(rows) < 100:
        return out
    split = rows[-100][0]
    valid = [r for r in rows if r[0] >= split and r[3] is not None]
    train = [r for r in rows if r[0] < split and r[1] < split and r[3] is not None]
    out.update(train_n=len(train), validation_n=len(valid),
               validation_start=datetime.fromtimestamp(split, CST).date().isoformat())
    if len(valid) < 100 or len(train) < 100:
        out['reason'] = '完整三模型的拟合或独立验收场次不足 100；保留原权重'
        return out
    keys = ('dc_hawkes', 'glicko', 'tabular')
    prior = np.array([.45, .35, .20])
    if incumbent is not None:
        # 旧文件可能参与过验证期调参，不能把它当作验证开始前已冻结的模型。
        since = parse_date_ts(incumbent.get('updatedAt')) if isinstance(incumbent, dict) else 0
        if not 0 < since < split:
            out['reason'] = '在用权重未在验证起点前冻结，等待新赛果'
            return out
        try:
            prior = np.asarray([incumbent['weights'][k] for k in keys], dtype=float)
        except (KeyError, ValueError, TypeError):
            out['reason'] = '在用权重不完整'
            return out
        if not np.isfinite(prior).all() or np.any(prior < 0) or prior.sum() <= 0:
            out['reason'] = '在用权重无效'
            return out
        prior = prior / prior.sum()
    out['before_weights'] = dict(zip(keys, prior.tolist()))

    def evaluate(batch, w):
        # 同样的无盘口收缩规则，不能用训练集的裸融合去对比校准后的概率。
        probs = np.array([uncertainty_shrink(w @ parts, u)[0] for _, _, _, parts, u in batch])
        err = probs - np.eye(3)[[r[2] for r in batch]]
        return float(np.mean(np.cumsum(err, axis=1)[:, :2] ** 2)), float(np.mean(np.sum(err ** 2, axis=1)))

    def loss(w):
        rps, brier = evaluate(train, w)
        return rps + .25 * brier + .015 * np.sum((w - prior) ** 2)

    fit = minimize(loss, prior, method='SLSQP', bounds=[(.1, .75), (.1, .75), (.05, .5)],
                   constraints=[{'type': 'eq', 'fun': lambda w: float(w.sum()) - 1}])
    if not fit.success or not np.isfinite(fit.x).all():
        out['reason'] = '拟合未收敛'
        return out
    rb, bb = evaluate(valid, prior)
    ra, ba = evaluate(valid, fit.x)
    passed = bool(bb - ba >= .002 and rb - ra >= .0005)
    out.update(candidate_weights=dict(zip(('dc_hawkes', 'glicko', 'tabular'), fit.x.tolist())),
               rps_before=rb, rps_after=ra, brier_before=bb, brier_after=ba,
               passed=passed, reason='独立验证达标，待发布' if passed else '独立验证未达标')
    return out


def publish_weights(repo, result, incumbent):
    """只由显式的定时任务入口调用。先准备可回滚的记录，再写入权重。"""
    if not (result.get('passed') and result.get('train_n', 0) >= 100 and result.get('validation_n', 0) >= 100
            and result['brier_before'] - result['brier_after'] >= .002
            and result['rps_before'] - result['rps_after'] >= .0005):
        return
    path = repo / 'aether_meta_weights.json'
    log = repo / 'model_params_changelog.json'
    if path.exists() and (not incumbent or json.loads(path.read_text(encoding='utf-8')) != incumbent):
        result['reason'] = '在用权重有变，跳过写入'
        return
    entries = json.loads(log.read_text(encoding='utf-8')) if log.exists() else []
    if not isinstance(entries, list):
        result['reason'] = '变更日志格式异常，保留原权重'
        return
    stamp = datetime.now(CST).isoformat()
    change = dict(time=stamp, model='aether_meta_weights', totalScored=result['validation_n'],
                  brierBefore=result['brier_before'], brierAfter=result['brier_after'],
                  before=result['before_weights'], after=result['candidate_weights'])
    state = dict(updatedAt=stamp, weights=result['candidate_weights'], metrics=dict(result, updated=True, reason='独立验证通过'))
    log.write_text(json.dumps(entries + [change], ensure_ascii=False, indent=2), encoding='utf-8')
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
    result.update(updated=True, reason='独立验证通过')


def run_walk_forward_backtest(repo_dir: str | Path, out_report: Optional[str | Path] = None,
                              *, apply_weights: bool = False) -> Dict[str, Any]:
    t0 = time.time()
    # 禁止加载当前 Elo、球员、赔率、伤停以及用历史赛果调出的权重。
    eng = AETHERFootEngine(Path(repo_dir))
    records = eng.scored_log()
    legacy = {id(m): old for m, _, old in records}
    outcomes, rows = [], []
    predictions = {k: [] for k in ('1_legacy_current', '2_aether_dc_mle', '3_aether_glicko2', '4_aether_foot_full')}

    def replay(m, day):
        pred = eng.predict_match(m.home, m.away, league=m.league, kickoff_ts=m.date_ts,
                                 intl_spf=[], use_hawkes=True, use_availability=False)
        sub = pred['submodels']
        dc, gl = safe_prob3(sub['dc_hawkes']), safe_prob3(sub['glicko2'])
        parts = None if sub['tabular'] is None else np.stack([dc, gl, safe_prob3(sub['tabular'])])
        y = outcome_from_score(m.hg, m.ag)
        outcomes.append(y)
        rows.append((day, m.known_ts, y, parts, pred['uncertainty']['epistemic_index']))
        for store, probs in zip(predictions.values(), (legacy[id(m)], dc, gl, safe_prob3(pred['probs']))):
            store.append(probs)

    eng.fit_full([m for m, _, _ in records], on_day=replay)
    # 只在回放结束后读取在用权重；禁止它污染回放时的历史特征与评分。
    incumbent = eng._load_json('aether_meta_weights.json')
    assessment = assess_weights(rows, incumbent)
    if apply_weights:
        publish_weights(Path(repo_dir), assessment, incumbent)
    report = {
        'model': 'AETHER-Foot · historical core',
        'evaluated_at': datetime.now(CST).isoformat(),
        'elapsed_sec': round(time.time() - t0, 2),
        'alias_pairs_loaded': eng.alias_pairs, 'tabular_backend': eng.tabular.backend,
        'protocol': '北京时间日初冻结；仅使用已入库结果；固定先验、无实时外部特征；原记录与回放信息集不同。',
        'arena': {k: evaluate_predictions(v, outcomes) for k, v in predictions.items()},
        'meta_weight_optimization': assessment,
    }
    if out_report:
        Path(out_report).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    return report


def paired_jingcai(fixture, fixtures, aliases):
    """同一联赛、双方同序且仅有一个时间近邻才复用竞足。北单时间可能是停售时刻。"""
    match, is_bd, _, start = fixture
    if not is_bd or not match.get('league'):
        return fixture

    def identity(row):
        # 避免将其它国家也叫 Nacional 的队伍全局合并。
        names = {'吉尔维森特': '吉维森特', '马德拉国民': '葡萄牙国民'} if row['league'] == '葡超' else {}
        return tuple(aliases.canonical(names.get(row[k], row[k])) for k in ('home', 'away'))

    candidates = [f for f in fixtures if not f[1] and f[0].get('league') == match['league']
                  and abs(start - f[3]) <= 15 * 60 and identity(f[0]) == identity(match)]
    return candidates[0] if len(candidates) == 1 else fixture


def run_today_predictions(repo_dir: str | Path, out_path: Optional[str | Path] = None) -> Dict[str, Any]:
    repo = Path(repo_dir)
    eng = AETHERFootEngine(repo)
    hist = eng.load_historical_matches()
    eng.fit_full(hist)
    eng.load_auxiliary_caches()  # 当期外部快照只服务未来场次，不倒灌进历史训练

    mj = eng._load_json("matches.json") or {}
    now_ts = time.time()
    results = []
    mkt_matched = 0
    elo_matched = 0

    fixtures = list(scheduled_fixtures(mj, now_ts))
    for entry in fixtures:
        m, is_bd, sd, _ = entry
        ref, ref_bd, ref_sd, start = paired_jingcai(entry, fixtures, eng.aliases)
        home, away = str(ref["home"]), str(ref["away"])
        code = str(m["code"])
        init_rec = {} if ref_bd else (eng.jc_init.get(f"{ref_sd}|{ref['code']}") or {})
        hk, ak = eng.aliases.canonical(home), eng.aliases.canonical(away)
        if hk in eng.elo_map or ak in eng.elo_map:
            elo_matched += 1
        pred = eng.predict_match(
            home=home, away=away, league=str(m.get("league") or ""), kickoff_ts=start,
            rq=m.get("rq"), jc_spf=valid_odds(ref.get("spf")),
            jc_init_spf=valid_odds(init_rec.get("spf")), use_hawkes=True,
        )
        if pred["market_gate"].get("used_market"):
            mkt_matched += 1
        if is_bd and not ref_bd:
            pred['sharedForecast'] = {'pool': 'jingcai', 'code': str(ref['code']), 'salesDate': ref_sd}
            pred['kelly'] = None  # 不把另一渠道的盘口参考挪到北单
        pred.update(home=m['home'], away=m['away'], code=code, pool="beidan" if is_bd else "jingcai", salesDate=sd,
                    kickoff=m.get("kickoff") or m.get("kickoffISO") or "")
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
    parser.add_argument('--apply-weights', action='store_true', help='通过独立验证后更新元权重及回滚日志')
    args = parser.parse_args()

    if not args.backtest and not args.predict_today:
        args.backtest = True
        args.predict_today = True

    if args.backtest:
        rep_file = Path(args.repo_dir) / args.report_out if not os.path.isabs(args.report_out) else Path(args.report_out)
        rep = run_walk_forward_backtest(args.repo_dir, rep_file, apply_weights=args.apply_weights)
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
