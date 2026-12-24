# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-24 18:00:36`

- 版本一致性校验与对齐：`20261223-205`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `no change

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[warn] 北京单场未解析到在售场次，保留旧 beidan`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 189 matches (7 live), 52,873 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-26", "code": "周六002", "type": "jingcai", "match": "阿斯顿维拉 vs 利兹联", "probs": [44.2, 27.0, 28.9], "lamH": 1.36, "lamA": 0.67}, {"salesDate": "2026-12-26", "code": "周六005", "type": "jingcai", "match": "埃弗顿 vs 桑德兰", "probs": [47.8, 25.0, 27.1], "lamH": 1.96, "lamA": 0.76}, {"salesDate": "2026-12-26", "code": "周六006", "type": "jingcai", "match": "托特纳姆热刺 vs 伯恩茅斯", "p`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 828, "wdlHitRate": 48.91, "avgBrier": 0.6582, "newBiasUpdates": 0, "teamsLearned": 626, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
