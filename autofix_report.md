# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2027-01-01 00:12:40`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2027-01-01 days=1 matches=9 beidan=157 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 294 matches (10 live), 79,449 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2027-01-01", "code": "BD46", "type": "beidan", "match": "布伦特福德 vs 水晶宫", "probs": [50.8, 21.3, 27.9], "lamH": 3.83, "lamA": 1.67}, {"salesDate": "2027-01-01", "code": "BD47", "type": "beidan", "match": "利物浦 vs 考文垂", "probs": [63.4, 20.3, 16.3], "lamH": 3.8, "lamA": 0.32}, {"salesDate": "2027-01-01", "code": "BD48", "type": "beidan", "match": "诺丁汉森林 vs 富勒姆", "probs": [5`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 24, "genSkipped": [], "scored": 2, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1161, "wdlHitRate": 47.98, "avgBrier": 0.6527, "newBiasUpdates": 4, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
