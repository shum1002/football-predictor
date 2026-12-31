# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-31 08:57:19`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `no change

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[warn] 北京单场未解析到在售场次，保留旧 beidan`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 273 matches (7 live), 74,282 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-31", "code": "BD46", "type": "beidan", "match": "考文垂 vs 布伦特福德", "probs": [24.3, 22.8, 52.9], "lamH": 0.57, "lamA": 3.17}, {"salesDate": "2026-12-31", "code": "BD47", "type": "beidan", "match": "水晶宫 vs 伯恩茅斯", "probs": [36.7, 25.3, 37.9], "lamH": 1.24, "lamA": 1.63}, {"salesDate": "2026-12-31", "code": "BD48", "type": "beidan", "match": "富勒姆 vs 阿森纳", "probs": [2`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 14, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1147, "wdlHitRate": 47.78, "avgBrier": 0.6543, "newBiasUpdates": 31, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
