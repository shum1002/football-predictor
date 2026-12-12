#!/usr/bin/env python3
"""
每小时全站功能板块自动检查与修复脚本（无人值守基础底座）：
1. 检查全站核心文件与 JSON 数据完整性；损坏时自动修复并重新同步；
2. 校验并自动对齐 version.json / sw.js / index.html / js/views_detail.js 版本号；
3. 自动运行竞彩+北单赛程/赛果同步、3日预测生成与结果回填（gen_predictions.py / gen_live_predictions.py）；
4. 运行公开模型检索与 Brier 自动优化器（autonomous_model_optimizer.py）；
5. 运行 preflight_check.js 验证全部锁死底层规则、JS 语法与函数引用完整性；
6. 输出 autofix_report.md。
"""
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CST = timezone(timedelta(hours=8))


def run_step(cmd: list[str], label: str, timeout: int = 120) -> tuple[bool, str]:
    try:
        p = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
        out = (p.stdout or "") + ("\n" + p.stderr if p.stderr else "")
        return p.returncode == 0, out.strip()[:400]
    except Exception as e:
        return False, str(e)


def repair_version_consistency() -> str:
    vj_p = ROOT / "version.json"
    vd_p = ROOT / "js" / "views_detail.js"
    sw_p = ROOT / "sw.js"
    ih_p = ROOT / "index.html"
    try:
        v_str = json.loads(vj_p.read_text(encoding="utf-8")).get("v", "").strip()
    except Exception:
        v_str = ""
    if not re.match(r"^\d{8}-\d+$", v_str):
        m = re.search(r'APP_VER\s*=\s*"([^"]+)"', vd_p.read_text(encoding="utf-8"))
        v_str = m.group(1) if m else datetime.now(CST).strftime("%Y%m%d-181")
        vj_p.write_text(json.dumps({"v": v_str}) + "\n", encoding="utf-8")
    v_num = v_str.split("-")[1]

    vd_txt = vd_p.read_text(encoding="utf-8")
    vd_new = re.sub(r'const APP_VER\s*=\s*"[^"]+"', f'const APP_VER = "{v_str}"', vd_txt)
    if vd_new != vd_txt:
        vd_p.write_text(vd_new, encoding="utf-8")

    sw_txt = sw_p.read_text(encoding="utf-8")
    sw_new = re.sub(r"football-predictor-v\d+", f"football-predictor-v{v_num}", sw_txt)
    sw_new = re.sub(r"\?v=\d{8}-\d+", f"?v={v_str}", sw_new)
    if sw_new != sw_txt:
        sw_p.write_text(sw_new, encoding="utf-8")

    ih_txt = ih_p.read_text(encoding="utf-8")
    ih_new = re.sub(r"\?v=\d{8}-\d+", f"?v={v_str}", ih_txt)
    if ih_new != ih_txt:
        ih_p.write_text(ih_new, encoding="utf-8")
    return v_str


def check_and_repair_json_caches() -> list[str]:
    actions = []
    defaults = {
        "matches.json": {"salesDate": datetime.now(CST).strftime("%Y-%m-%d"), "matches": [], "upcomingDays": [], "beidan": [], "results": [], "recentJc": [], "recentBd": []},
        "live_now.json": {"updatedCst": datetime.now(CST).strftime("%Y-%m-%d %H:%M"), "count": 0, "liveCount": 0, "matches": []},
        "leisu_ds_cache.json": {"updatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M"), "date": datetime.now(CST).strftime("%Y-%m-%d"), "matches": []},
        "live_extra_cache.json": {"updatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M"), "updatedIso": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "matches": []},
        "predictions_log.json": {"generatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M"), "entries": []},
        "predictions_live_log.json": {"generatedAt": datetime.now(CST).strftime("%Y-%m-%d %H:%M"), "entries": []},
        "model_params.json": {"version": "20261212-181", "calS": 0.66, "weights": {"dc": 0.45, "bp": 0.30, "nb": 0.25}, "teamBias": {}, "scoredKeys": []},
    }
    for fname, fallback in defaults.items():
        p = ROOT / fname
        broken = False
        if not p.exists():
            broken = True
        else:
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    broken = True
            except Exception:
                broken = True
        if broken:
            p.write_text(json.dumps(fallback, ensure_ascii=False, indent=2), encoding="utf-8")
            actions.append(f"repaired broken/missing {fname}")
    return actions


def main() -> int:
    now_bj = datetime.now(CST)
    logs = []
    failed = False

    # 1) 检查并自动修复版本一致性和 JSON 缓存骨架
    ver = repair_version_consistency()
    repairs = check_and_repair_json_caches()
    logs.append(f"- 版本一致性校验与对齐：`{ver}`")
    logs.append(f"- JSON 缓存结构检查与修复：{', '.join(repairs) if repairs else '全部完好'}")

    # 2) 同步竞彩/北单赛程 & 实时赛程
    for script, label in [
        ([sys.executable, "scripts/sync_jingcai.py"], "同步 matches.json（竞足+北单）"),
        ([sys.executable, "scripts/sync_live_now.py"], "同步 live_now.json（3日赛程+赛果）"),
        ([sys.executable, "scripts/gen_predictions.py"], "每小时刷新竞足+北单3日预测与赛果评分"),
        ([sys.executable, "scripts/gen_live_predictions.py"], "每小时刷新全量48h预测与赛果评分"),
        ([sys.executable, "scripts/autonomous_model_optimizer.py"], "公开预测模型检索与 Brier/偏置自学习优化"),
    ]:
        ok, out = run_step(script, label, timeout=480)
        logs.append(f"- {label}：{'✅' if ok else '⚠️'} `{out or 'done'}`")
        if not ok and "gen_predictions" in script[1]:
            failed = True

    # 3) 运行预发布与锁死核心规则检查（preflight_check.js）
    node_bin = shutil.which("node")
    if node_bin:
        ok_pf, out_pf = run_step([node_bin, "scripts/preflight_check.js", "--no-smoke"], "preflight_check（语法/引用/锁死底层校验）", timeout=60)
        logs.append(f"- 全站语法与锁死核心规则门禁：{'✅ PASS' if ok_pf else '❌ FAIL'}")
        if not ok_pf:
            failed = True
            logs.append(f"  ```\n{out_pf}\n  ```")
    else:
        logs.append("- 全站语法与锁死核心规则门禁：⏭️ 本机未安装 node（CI Ubuntu 环境强制执行）")

    report = f"# 每小时全站自动巡检与修复报告\n\n- 巡检时间（北京时间）：`{now_bj.strftime('%Y-%m-%d %H:%M:%S')}`\n\n" + "\n".join(logs) + "\n"
    (ROOT / "autofix_report.md").write_text(report, encoding="utf-8")
    print(report)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
