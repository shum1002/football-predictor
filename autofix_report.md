# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-27 04:43:11`

- 版本一致性校验与对齐：`20261226-213`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-27 days=2 matches=10 beidan=67 results=18

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 263 matches (11 live), 70,327 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-25", "code": "BD16", "score": "1:2"}, {"salesDate": "2026-12-25", "code": "BD20", "score": "1:1"}, {"salesDate": "2026-12-25", "code": "BD8", "score": "1:0"}, {"salesDate": "2026-12-26", "code": "BD13", "score": "4:4"}], "skipped": [], "changed": true}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 2, "genSkipped": [], "scored": 35, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 993, "wdlHitRate": 47.94, "avgBrier": 0.6561, "newBiasUpdates": 68, "teamsLearned": 682, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
