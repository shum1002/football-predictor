# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-22 15:27:13`

- 版本一致性校验与对齐：`20261221-202`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `no change

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 128 matches (8 live), 38,800 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-22", "code": "周二001", "type": "jingcai", "match": "布拉加 vs 维塞乌", "probs": [41.3, 24.9, 33.8], "lamH": 1.65, "lamA": 1.37}, {"salesDate": "2026-12-22", "code": "周二002", "type": "jingcai", "match": "国际米兰 vs 拉齐奥", "probs": [42.0, 25.5, 32.5], "lamH": 1.56, "lamA": 1.15}, {"salesDate": "2026-12-22", "code": "周二003", "type": "jingcai", "match": "里斯本竞技 vs 埃斯托里尔", "pr`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 0, "changed": false, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 820, "wdlHitRate": 48.9, "avgBrier": 0.6593, "newBiasUpdates": 0, "teamsLearned": 626, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
