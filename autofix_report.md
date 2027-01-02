# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2027-01-02 16:57:04`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2027-01-02 days=3 matches=44 beidan=121 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 302 matches (22 live), 81,959 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2027-01-02", "code": "周六006", "type": "jingcai", "match": "阿森纳 vs 伊普斯维奇", "probs": [60.6, 20.8, 18.6], "lamH": 3.7, "lamA": 0.47}, {"salesDate": "2027-01-02", "code": "周六007", "type": "jingcai", "match": "布伦特福德 vs 水晶宫", "probs": [50.8, 21.3, 27.9], "lamH": 3.83, "lamA": 1.67}, {"salesDate": "2027-01-02", "code": "周六008", "type": "jingcai", "match": "桑德兰 vs 赫尔城", "prob`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 1, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1213, "wdlHitRate": 47.9, "avgBrier": 0.6503, "newBiasUpdates": 2, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
