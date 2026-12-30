# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-30 11:23:28`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-30 days=2 matches=10 beidan=58 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 221 matches (9 live), 61,269 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-30", "code": "周三009", "type": "jingcai", "match": "埃斯托里尔 vs 阿尔维卡", "probs": [37.5, 27.5, 34.9], "lamH": 0.93, "lamA": 1.0}, {"salesDate": "2026-12-31", "code": "周四001", "type": "jingcai", "match": "中央海岸水手 vs 墨尔本城", "probs": [37.4, 27.2, 35.4], "lamH": 0.96, "lamA": 1.08}], "scored": [{"salesDate": "2026-12-29", "code": "BD42", "score": "3:1"}], "skipped": [], `
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 3, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1113, "wdlHitRate": 47.89, "avgBrier": 0.6557, "newBiasUpdates": 5, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
