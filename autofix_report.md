# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-28 03:32:49`

- 版本一致性校验与对齐：`20261226-213`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-28 days=1 matches=4 beidan=45 results=17

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[warn] 北单赛果回填失败: HTTP Error 418:`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 226 matches (15 live), 61,365 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-25", "code": "BD62", "score": "2:2"}, {"salesDate": "2026-12-25", "code": "BD65", "score": "0:0"}, {"salesDate": "2026-12-25", "code": "BD72", "score": "4:0"}], "skipped": [], "changed": true}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 5, "genSkipped": [], "scored": 16, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1033, "wdlHitRate": 47.82, "avgBrier": 0.6568, "newBiasUpdates": 35, "teamsLearned": 695, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
