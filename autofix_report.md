# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-25 10:57:36`

- 版本一致性校验与对齐：`20261225-209`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-26 days=1 matches=6 beidan=97 results=15

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 189 matches (9 live), 52,012 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-25", "code": "BD1", "type": "beidan", "match": "西悉尼流浪者 vs 纽卡斯尔喷气机", "probs": [51.2, 21.0, 27.8], "lamH": 4.14, "lamA": 1.8}, {"salesDate": "2026-12-25", "code": "BD2", "type": "beidan", "match": "阿斯顿维拉 vs 利兹联", "probs": [44.2, 27.0, 28.9], "lamH": 1.36, "lamA": 0.67}, {"salesDate": "2026-12-25", "code": "BD3", "type": "beidan", "match": "博尔顿 vs 伯恩利", "probs": `
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 0, "changed": false, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 913, "wdlHitRate": 48.85, "avgBrier": 0.6532, "newBiasUpdates": 85, "teamsLearned": 669, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
