# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-27 00:10:04`

- 版本一致性校验与对齐：`20261226-213`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-26 days=3 matches=12 beidan=51 results=8

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[carry] 结转未开赛旧场次 2 场`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 262 matches (68 live), 70,321 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-25", "code": "BD2", "score": "2:0"}, {"salesDate": "2026-12-25", "code": "BD3", "score": "2:1"}, {"salesDate": "2026-12-25", "code": "BD5", "score": "2:2"}, {"salesDate": "2026-12-26", "code": "周六002", "score": "2:0"}, {"salesDate": "2026-12-26", "code": "周六003", "score": "1:0"}, {"salesDate": "2026-12-26", "code": "周六004", "score": "2:1"}], "ski`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 5, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 925, "wdlHitRate": 49.3, "avgBrier": 0.6512, "newBiasUpdates": 12, "teamsLearned": 670, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
