# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-29 08:53:47`

- 版本一致性校验与对齐：`20261228-214`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `no change

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[warn] 北京单场未解析到在售场次，保留旧 beidan`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 197 matches (8 live), 55,274 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-28", "code": "周一004", "score": "3:1"}], "skipped": [], "changed": true}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 14, "genSkipped": [], "scored": 3, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1050, "wdlHitRate": 48.0, "avgBrier": 0.6558, "newBiasUpdates": 7, "teamsLearned": 698, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
