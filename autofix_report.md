# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-26 10:50:55`

- 版本一致性校验与对齐：`20261225-210`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-26 days=2 matches=13 beidan=97 results=15

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 210 matches (2 live), 57,623 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [], "skipped": [], "changed": false}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 3, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 913, "wdlHitRate": 48.85, "avgBrier": 0.6532, "newBiasUpdates": 0, "teamsLearned": 669, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
