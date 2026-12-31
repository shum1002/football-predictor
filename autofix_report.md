# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-31 15:49:23`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-31 days=2 matches=10 beidan=159 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 276 matches (8 live), 74,875 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2027-01-01", "code": "周五001", "type": "jingcai", "match": "西悉尼漫步者 vs 麦克阿瑟FC", "probs": [39.1, 23.1, 37.7], "lamH": 2.07, "lamA": 2.34}, {"salesDate": "2027-01-01", "code": "周五002", "type": "jingcai", "match": "米尔沃尔 vs 伍尔弗汉普顿", "probs": [41.7, 25.1, 33.2], "lamH": 1.63, "lamA": 1.29}, {"salesDate": "2027-01-01", "code": "周五003", "type": "jingcai", "match": "伯明翰 vs 朴次茅斯`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1157, "wdlHitRate": 48.06, "avgBrier": 0.6529, "newBiasUpdates": 10, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
