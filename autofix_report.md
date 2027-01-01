# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2027-01-01 11:40:23`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2027-01-01 days=3 matches=41 beidan=157 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 292 matches (2 live), 78,952 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2027-01-02", "code": "周六001", "type": "jingcai", "match": "悉尼FC vs 布里斯班狮吼", "probs": [41.4, 24.3, 34.4], "lamH": 1.86, "lamA": 1.6}, {"salesDate": "2027-01-02", "code": "周六002", "type": "jingcai", "match": "卡利亚里 vs 热那亚", "probs": [36.0, 34.2, 29.8], "lamH": 0.36, "lamA": 0.28}, {"salesDate": "2027-01-02", "code": "周六003", "type": "jingcai", "match": "巴列卡诺 vs 马德里竞技", "`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 0, "changed": false, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1163, "wdlHitRate": 47.89, "avgBrier": 0.6529, "newBiasUpdates": 0, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
