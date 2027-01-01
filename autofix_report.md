# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2027-01-02 04:45:10`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2027-01-02 days=2 matches=32 beidan=123 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 296 matches (5 live), 79,572 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-31", "code": "BD10", "score": "3:0"}, {"salesDate": "2026-12-31", "code": "BD12", "score": "3:1"}, {"salesDate": "2026-12-31", "code": "BD14", "score": "1:0"}, {"salesDate": "2026-12-31", "code": "BD15", "score": "1:2"}, {"salesDate": "2026-12-31", "code": "BD17", "score": "1:2"}, {"salesDate": "2026-12-31", "code": "BD18", "score": "2:2"}, {"sal`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 24, "genSkipped": [], "scored": 24, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1208, "wdlHitRate": 47.85, "avgBrier": 0.6514, "newBiasUpdates": 42, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
