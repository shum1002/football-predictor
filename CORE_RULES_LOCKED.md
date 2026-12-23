# 不可删除/不可修改的最底层核心逻辑清单（LOCKED CORE RULES）

以下为本仓库最基础、最底层的永久锁定规则，**只允许往里增加功能与数据覆盖，严禁删减、覆盖或绕过**；由 `scripts/preflight_check.js` 与 `.github/workflows/preflight.yml` / `.github/workflows/hourly-autofix.yml` 强制门禁校验：

1. **正在进行比赛的硬性优先级排序（`js/app_core.js` -> `CORE_IMMUTABLE_RULES` / `cardLotteryTier` / `sortLiveGroupsByImportance`）**
   - 档位优先级（写死不可改）：`竞足 + 北单（0）` > `仅竞足（1）` > `仅北单（2）` > `普通赛事（3）`。
   - 同档位内部严格按**国际赛事重点与知名度**排序（国际大赛 → 洲际俱乐部赛事 → 五大联赛 → 欧洲主流次级 → 亚洲/美洲主流 → 地方/青年/女足）。
   - 卡片上必须保留并明确显示 `竞` 与 `北` 标记（含开赛后近 36 小时通过 `recentJc` / `recentBd` 持久化保留）。

2. **今日赛程与完赛时间窗口（`js/app_core.js` -> `sortTodayChronologically` / `setTodaySub`）**
   - 顶部必须标注具体北京时间日期。
   - 默认「赛程」：显示北京时间当前时间至当天 `23:59` 的比赛，按开赛时间升序排列（忽略联赛优先级）。
   - 右侧「完赛」：显示当天 `00:00` 至当前时间已完赛的比赛，按开赛时间倒序排列。
   - 每张卡片均须显示 `MM-DD HH:MM` 具体日期时间，DS 列表卡片等宽且尾部标志单行对齐。

3. **后台无人值守自动巡检与数据保障（无需用户在线）**
   - **数据源红线（大风 2026-12-10 定、2026-12-23 重申）**：雷速体育与 DS 足球只作人工对照，绝不抓取、绝不再发布；所有自动巡检只用合法源（ESPN / SportScore / BSD / TheSportsDB / SportStats 等）。
   - **每 10 分钟**（`.github/workflows/live-cross-check.yml` + `scripts/live_cross_check.py`）：以 SportScore 合法 feed 交叉对比本站正在进行的比赛，主源缺失场次以 SportScore 补齐。
   - **每日 00:01 北京时间**（`.github/workflows/daily-coverage-check.yml` + `scripts/daily_coverage_check.py`）：统计当天 + 后两天（共 3 天）合法源赛程覆盖并出报告；`leisu_ds_cache.json` 保持空结构仅供前端兼容。
   - **每小时全站自检与自修复**（`.github/workflows/hourly-autofix.yml` + `scripts/hourly_site_autofix.py`）：检查并自动修复全站功能板块、JSON 缓存、版本一致性与核心锁定规则。

4. **预测板块自动积累、更新与模型自学习（`scripts/gen_predictions.py`、`scripts/gen_live_predictions.py`、`scripts/autonomous_model_optimizer.py`、`model_params.json`）**
   - 每小时自动刷新并同步赛果评分，覆盖当天及后两天所有**竞足 + 北单**比赛。
   - 全天自动检索公开库预测模型与本地 Brier 交叉验证；参数优化须过门槛（已评分样本 >= 100、Brier 改善 >= 0.002）才可入库，每次变更写入 `model_params_changelog.json` 可回滚，不满足门槛只出报告不改参数（大风 2026-12-23 定）。
