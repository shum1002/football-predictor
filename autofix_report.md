# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-25 18:06:49`

- 版本一致性校验与对齐：`20261225-210`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-26 days=2 matches=13 beidan=97 results=15

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 189 matches (11 live), 51,620 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-26", "code": "周六001", "type": "jingcai", "match": "西悉尼漫步者 vs 纽卡斯尔喷气机", "probs": [49.8, 21.1, 29.2], "lamH": 4.14, "lamA": 2.05}, {"salesDate": "2026-12-27", "code": "周日001", "type": "jingcai", "match": "墨尔本城 vs 奥克兰FC", "probs": [39.5, 25.2, 35.3], "lamH": 1.46, "lamA": 1.44}, {"salesDate": "2026-12-27", "code": "周日002", "type": "jingcai", "match": "阿德莱德联 vs 中央`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 2, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 913, "wdlHitRate": 48.85, "avgBrier": 0.6532, "newBiasUpdates": 0, "teamsLearned": 669, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
