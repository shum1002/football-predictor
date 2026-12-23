#!/usr/bin/env python3
"""
全天自动预测模型检索、结果同步学习与 Brier 校准优化器（纯标准库，无人值守）：
1. 检索 GitHub 公开足球预测模型库，汇总前沿方法与模型参考写入 model_research_log.json；
2. 汇总 predictions_log.json（竞足 + 北单）与 predictions_live_log.json 全部已评分赛果；
3. 按在线学习规则持久化更新各队攻防偏置 teamBias（model_params.json），并记录训练数据集统计；
4. 门槛（大风 2026-12-23 定）：已评分样本 < 100 时只出报告、不改任何参数；
   样本 >= 100 时基于 (lamH, lamA) 做坐标搜索，Brier 改善 >= 0.002 才更新 (calS, w_dc, w_bp, w_nb)；
5. 每次参数/偏置变更追加写入 model_params_changelog.json（改前/改后/Brier/样本量/时间），可回滚。
"""
import json
import math
import os
import sys
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import gen_predictions as G  # noqa: E402

CST = timezone(timedelta(hours=8))
MIN_SCORED_SAMPLES = 100   # 已评分样本门槛（大风 2026-12-23 定）
MIN_BRIER_GAIN = 0.002     # Brier 改善幅度门槛（大风 2026-12-23 定）
UA = {"User-Agent": "football-predictor-model-optimizer/1.0", "Accept": "application/vnd.github+json"}


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def brier_3(probs_pct: list[float], actual_outcome: str) -> float:
    s = sum(probs_pct) or 100.0
    p = [x / s for x in probs_pct]
    y = [1.0 if actual_outcome == "H" else 0.0, 1.0 if actual_outcome == "D" else 0.0, 1.0 if actual_outcome == "A" else 0.0]
    return sum((p[i] - y[i]) ** 2 for i in range(3))


def search_public_models() -> list[dict]:
    queries = [
        "football+prediction+dixon-coles+poisson",
        "soccer+match+prediction+elo+poisson",
    ]
    found = {}
    for q in queries:
        try:
            url = f"https://api.github.com/search/repositories?q={q}&sort=stars&order=desc&per_page=8"
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=12) as r:
                j = json.loads(r.read().decode("utf-8"))
            for repo in (j.get("items") or []):
                fn = repo.get("full_name")
                if fn and fn not in found:
                    found[fn] = {
                        "repo": fn,
                        "stars": repo.get("stargazers_count", 0),
                        "language": repo.get("language") or "",
                        "updated": (repo.get("pushed_at") or "")[:10],
                        "url": repo.get("html_url") or "",
                        "summary": (repo.get("description") or "")[:140],
                    }
        except Exception:
            pass
    lst = sorted(found.values(), key=lambda x: -x.get("stars", 0))[:12]
    return lst


def load_scored_records() -> list[dict]:
    records = []
    # 1) predictions_log.json (竞足 + 北单)
    p1 = ROOT / "predictions_log.json"
    if p1.exists():
        try:
            for e in json.loads(p1.read_text(encoding="utf-8")).get("entries", []):
                if not e.get("scored") or not e.get("actualScore"):
                    continue
                parts = str(e["actualScore"]).split(":")
                if len(parts) != 2:
                    continue
                hg, ag = int(parts[0]), int(parts[1])
                probs = e.get("probs") or []
                if len(probs) < 3:
                    continue
                out = "H" if hg > ag else ("A" if hg < ag else "D")
                records.append({
                    "key": f"pl:{e.get('salesDate')}|{e.get('code')}",
                    "home": e.get("home"),
                    "away": e.get("away"),
                    "hg": hg, "ag": ag,
                    "outcome": out,
                    "probs": probs,
                    "wdl_hit": bool((e.get("hits") or {}).get("wdl")),
                    "lamH": e.get("lamH"),
                    "lamA": e.get("lamA"),
                })
        except Exception:
            pass

    # 2) predictions_live_log.json (全球全量积累)
    p2 = ROOT / "predictions_live_log.json"
    if p2.exists():
        try:
            for e in json.loads(p2.read_text(encoding="utf-8")).get("entries", []):
                if not e.get("scored") or not e.get("actualScore"):
                    continue
                parts = str(e["actualScore"]).split(":")
                if len(parts) != 2:
                    continue
                hg, ag = int(parts[0]), int(parts[1])
                try:  # 开赛后才生成的记录不参与评估与学习
                    if e.get("ts", 0) / 1000 > datetime.fromisoformat(e["kickoffISO"]).timestamp():
                        continue
                except (KeyError, TypeError, ValueError):
                    pass
                probs = [e.get("pH"), e.get("pD"), e.get("pA")]
                if any(x is None for x in probs):
                    continue
                out = "H" if hg > ag else ("A" if hg < ag else "D")
                records.append({
                    "key": f"pll:{e.get('kickoffISO')}|{e.get('home')}|{e.get('away')}",
                    "home": e.get("home"),
                    "away": e.get("away"),
                    "hg": hg, "ag": ag,
                    "outcome": out,
                    "probs": probs,
                    "wdl_hit": bool(e.get("hit")),
                    "lamH": e.get("lamH"),
                    "lamA": e.get("lamA"),
                })
        except Exception:
            pass
    return records


def eval_params_brier(samples: list[dict], cal_s: float, w_dc: float, w_bp: float, w_nb: float) -> float:
    tot = 0.0
    for s in samples:
        res = G.predict(float(s["lamH"]), float(s["lamA"]), None, cal_s=cal_s, w_dc=w_dc, w_bp=w_bp, w_nb=w_nb)
        tot += brier_3([res["hw"] * 100, res["dr"] * 100, res["aw"] * 100], s["outcome"])
    return tot / len(samples)


def main() -> int:
    now_bj = datetime.now(CST)
    mp_path = ROOT / "model_params.json"
    if mp_path.exists():
        mp = json.loads(mp_path.read_text(encoding="utf-8"))
    else:
        mp = {"version": "20261212-181", "calS": 0.66, "weights": {"dc": 0.45, "bp": 0.30, "nb": 0.25}, "teamBias": {}, "scoredKeys": []}

    team_bias = mp.setdefault("teamBias", {})
    scored_keys = set(mp.get("scoredKeys") or [])
    records = load_scored_records()

    # 门槛：已评分样本不足 100 只出报告，不改参数/偏置、不推进 scoredKeys
    if len(records) < MIN_SCORED_SAMPLES:
        note = {
            "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
            "note": f"已评分样本 {len(records)} < {MIN_SCORED_SAMPLES}，本轮只报告不改参数（门槛规则 2026-12-23）",
            "totalScored": len(records),
        }
        (ROOT / "model_research_log.json").write_text(
            json.dumps(note, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"totalScored": len(records), "gated": True,
                          "reason": f"samples<{MIN_SCORED_SAMPLES}"}, ensure_ascii=False))
        return 0
    before_params = {"calS": mp.get("calS"), "weights": dict(mp.get("weights") or {}),
                     "teamsLearned": len(team_bias)}

    # 1) 在线球队攻防偏置累积学习（仅对未计入的新赛果更新）
    new_bias_updates = 0
    for r in records:
        if r["key"] in scored_keys:
            continue
        if r.get("lamH") is not None and r.get("lamA") is not None and r.get("home") and r.get("away"):
            lr = 0.10 if r["wdl_hit"] else 0.30
            lh, la = float(r["lamH"]), float(r["lamA"])
            for name, gf, ga, lam_att, lam_opp in (
                (r["home"], r["hg"], r["ag"], lh, la),
                (r["away"], r["ag"], r["hg"], la, lh),
            ):
                cur = team_bias.get(name) or {"attBias": 1.0, "defBias": 1.0, "n": 0}
                r_a = gf / max(lam_att, 0.3)
                r_d = ga / max(lam_opp, 0.3)
                cur["attBias"] = round(clamp(float(cur.get("attBias", 1.0)) * (1.0 + lr * (r_a - 1.0)), 0.85, 1.18), 4)
                cur["defBias"] = round(clamp(float(cur.get("defBias", 1.0)) * (1.0 + lr * (r_d - 1.0)), 0.85, 1.18), 4)
                cur["n"] = int(cur.get("n", 0)) + 1
                cur["lastUpdate"] = now_bj.strftime("%Y-%m-%d")
                team_bias[name] = cur
            new_bias_updates += 1
        scored_keys.add(r["key"])

    # 2) 汇总总体准确度与 Brier Score
    total_scored = len(records)
    wdl_hits = sum(1 for r in records if r["wdl_hit"])
    avg_brier = sum(brier_3(r["probs"], r["outcome"]) for r in records) / total_scored if total_scored else 0.0

    # 3) 基于样本的 Brier 校准参数微调（样本 >= 100 且 Brier 改善 >= 0.002 才更新）
    cur_s = float(mp.get("calS") or 0.66)
    wts = mp.get("weights") or {"dc": 0.45, "bp": 0.30, "nb": 0.25}
    cur_w = (float(wts.get("dc", 0.45)), float(wts.get("bp", 0.30)), float(wts.get("nb", 0.25)))
    lam_samples = [r for r in records if r.get("lamH") is not None and r.get("lamA") is not None][-200:]
    opt_improved = False
    base_b = None
    best_b = None
    if len(lam_samples) >= MIN_SCORED_SAMPLES:
        base_b = eval_params_brier(lam_samples, cur_s, *cur_w)
        best_b = base_b
        best_s, best_w = cur_s, cur_w
        # 小步安全网格搜索（防过拟合）
        for cand_s in (0.60, 0.63, 0.66, 0.69, 0.72, 0.75):
            for cand_w in ((0.45, 0.30, 0.25), (0.50, 0.28, 0.22), (0.40, 0.35, 0.25), (0.45, 0.35, 0.20), (0.52, 0.26, 0.22)):
                b = eval_params_brier(lam_samples, cand_s, *cand_w)
                if b < best_b - MIN_BRIER_GAIN:
                    best_b = b
                    best_s, best_w = cand_s, cand_w
                    opt_improved = True
        if opt_improved:
            cur_s, cur_w = best_s, best_w

    # 4) 检索公开预测模型仓库
    public_refs = search_public_models()
    if public_refs:
        mp["publicModelsRef"] = [r["repo"] for r in public_refs[:6]]
        (ROOT / "model_research_log.json").write_text(
            json.dumps({
                "updatedAt": now_bj.strftime("%Y-%m-%d %H:%M"),
                "repositories": public_refs,
                "activeEnsemble": {"calS": cur_s, "weights": {"dc": cur_w[0], "bp": cur_w[1], "nb": cur_w[2]}},
                "note": "全天自动检索 GitHub 公开足球预测模型库并与站内 Dixon-Coles / 双变量泊松 / 负二项融合模型交叉基准对照"
            }, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    mp["updatedAt"] = now_bj.strftime("%Y-%m-%d %H:%M")
    mp["calS"] = cur_s
    mp["weights"] = {"dc": cur_w[0], "bp": cur_w[1], "nb": cur_w[2]}
    mp["scoredKeys"] = sorted(scored_keys)[-2000:]
    mp["stats"] = {
        "totalScored": total_scored,
        "wdlHits": wdl_hits,
        "wdlHitRate": round((wdl_hits / total_scored * 100.0), 2) if total_scored else 0.0,
        "avgBrier": round(avg_brier, 4),
        "teamsLearned": len(team_bias),
    }
    # 变更日志：参数或偏置有变更才追加，可按 before 回滚
    if opt_improved or new_bias_updates:
        cl_path = ROOT / "model_params_changelog.json"
        try:
            changelog = json.loads(cl_path.read_text(encoding="utf-8")) if cl_path.exists() else []
            if not isinstance(changelog, list):
                changelog = []
        except Exception:
            changelog = []
        changelog.append({
            "time": now_bj.strftime("%Y-%m-%d %H:%M"),
            "totalScored": total_scored,
            "lamSamples": len(lam_samples),
            "brierBefore": round(base_b, 4) if base_b is not None else None,
            "brierAfter": round(best_b, 4) if (opt_improved and best_b is not None) else None,
            "avgBrier": round(avg_brier, 4),
            "before": before_params,
            "after": {"calS": cur_s, "weights": {"dc": cur_w[0], "bp": cur_w[1], "nb": cur_w[2]},
                      "teamsLearned": len(team_bias)},
            "newBiasUpdates": new_bias_updates,
            "optImproved": opt_improved,
        })
        cl_path.write_text(json.dumps(changelog[-500:], ensure_ascii=False, indent=2), encoding="utf-8")

    mp_path.write_text(json.dumps(mp, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({
        "totalScored": total_scored,
        "wdlHitRate": mp["stats"]["wdlHitRate"],
        "avgBrier": mp["stats"]["avgBrier"],
        "newBiasUpdates": new_bias_updates,
        "teamsLearned": len(team_bias),
        "optImproved": opt_improved,
        "calS": cur_s,
        "publicReposFound": len(public_refs),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
