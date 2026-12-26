# AETHER-Foot v1.1 接入指南（适配 shum1002/football-predictor）

本压缩包按你仓库的真实目录结构打包，**零破坏、不改 `matches.json` 结构、不触碰 `CORE_RULES_LOCKED.md` 任何锁定规则**，全部免绑卡运行在 GitHub Actions 免费算力上。

## 一、压缩包文件清单（直接按路径放进仓库）

| 文件路径 | 作用 |
| :--- | :--- |
| `scripts/aether_foot_model.py` | AETHER-Foot v1.1 完整五层预测引擎 + 中英文队名自动映射 + 严格 Walk-Forward 影子赛马场 |
| `.github/workflows/aether-predictions.yml` | 每 30 分钟自动在 GitHub Actions 跑预测并提交 `aether_predictions.json` 与 `aether_arena_report.json` |
| `js/aether_adapter.js` | 前端非侵入式适配器（拉取后端单一口径预测，异常时自动降级回原模型） |
| `INTEGRATION_GUIDE.md` | 本接入说明 |

## 二、3 步完成上线

### 第 1 步：提交文件并手动触发一次工作流
1. 将上述 3 个代码文件按相同目录放入你的 `football-predictor` 仓库并推送到 `main`。
2. 打开 GitHub 仓库的 **Actions** → 选中 **AETHER-Foot Predictions & Arena (30m)** → 点击 **Run workflow**。
3. 约 1 分钟后，仓库根目录会自动生成：
   - `aether_predictions.json`（今日竞足 + 北单全量单一口径预测）
   - `aether_arena_report.json`（旧模型 vs 新模型严格无穿越 RPS / Brier / ECE 对比报告）

### 第 2 步：在 `index.html` 引入适配器（仅加 1 行）
在 `index.html` 中 `js/predict_engine.js`（或 `js/app_core.js`）附近加入：

```html
<script defer src="./js/aether_adapter.js?v=20261226-aether1"></script>
```

### 第 3 步：在 `js/predict_engine.js` 预测栏目挂载渲染（仅加 3 行）
1. 在预测列表加载前预加载一次：
```js
if (window.AetherFoot) window.AetherFoot.load();
```
2. 在比赛列表卡片（如 `jcRow(m)` 返回的 HTML 末尾）追加紧凑徽章：
```js
const _ap = window.AetherFoot && window.AetherFoot.lookup(m.home, m.away, m.code);
const _aetherBadge = _ap ? window.AetherFoot.renderBadgeHtml(_ap) : "";
```
3. 在预测详情展开卡片中追加统一校准详情卡：
```js
const _aetherCard = _ap ? window.AetherFoot.renderDetailCardHtml(_ap) : "";
```

## 三、本地测试命令（可选）

```bash
pip install numpy scipy lightgbm
python3 scripts/aether_foot_model.py --repo-dir . --backtest --predict-today
```

## 四、v1.1 新增能力说明
- **伤停/阵容联动**：自动读取 `intel.json`（含 1,050 条 `aliasIndex` 别名与 `impactModifier`）及 `fpl_cache.json`（按前/中/后卫位置与出战概率加权），防重复扣分并同步调高伤停不确定性。
- **Walk-Forward 元权重自动寻优**：回测样本 ≥ 100 场时自动在单纯形上做 SLSQP 寻优（目标 `RPS + 0.25×Brier`），仅当 RPS 与 Brier 双达标才写入 `aether_meta_weights.json`，不达标自动回滚保持稳健。
