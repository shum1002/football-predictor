# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-23 10:03:35`

- 版本一致性校验与对齐：`20261221-202`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：⚠️ `[warn] 500 主赛程页未解析到在售场次，切足彩网备用源
[fatal] 足彩网备用源也失败: 足彩网主页未解析到在售场次，退出不写文件`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 109 matches (8 live), 33,793 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [], "skipped": [], "changed": false}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 2, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 826, "wdlHitRate": 49.03, "avgBrier": 0.6579, "newBiasUpdates": 3, "teamsLearned": 626, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
