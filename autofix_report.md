# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-30 00:22:25`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-29 days=2 matches=23 beidan=99 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[carry] 结转未开赛旧场次 15 场`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 219 matches (9 live), 60,908 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-29", "code": "BD1", "score": "1:2"}, {"salesDate": "2026-12-29", "code": "周二001", "score": "1:2"}], "skipped": [], "changed": true}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 2, "genSkipped": [], "scored": 1, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1053, "wdlHitRate": 48.15, "avgBrier": 0.655, "newBiasUpdates": 3, "teamsLearned": 698, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
