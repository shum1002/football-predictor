# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-29 15:59:49`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-29 days=2 matches=24 beidan=100 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 203 matches (11 live), 56,558 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-29", "code": "周二002", "type": "jingcai", "match": "雷克斯汉姆 vs 布莱克本", "probs": [59.2, 22.0, 18.8], "lamH": 3.14, "lamA": 0.38}, {"salesDate": "2026-12-29", "code": "周二003", "type": "jingcai", "match": "卡萨皮亚 vs 法马利康", "probs": [27.9, 24.9, 47.2], "lamH": 0.63, "lamA": 2.28}, {"salesDate": "2026-12-29", "code": "周二004", "type": "jingcai", "match": "赫尔城 vs 利兹联", "pr`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1050, "wdlHitRate": 48.0, "avgBrier": 0.6558, "newBiasUpdates": 0, "teamsLearned": 698, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
