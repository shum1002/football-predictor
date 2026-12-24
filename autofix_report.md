# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-25 01:09:08`

- 版本一致性校验与对齐：`20261223-205`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `no change

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[warn] 北京单场未解析到在售场次，保留旧 beidan`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 192 matches (1 live), 52,719 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-25", "code": "BD12", "type": "beidan", "match": "阿布罗斯 vs 因弗内斯", "probs": [41.2, 25.4, 33.4], "lamH": 1.52, "lamA": 1.24}, {"salesDate": "2026-12-25", "code": "BD13", "type": "beidan", "match": "艾尔联 vs 摩顿", "probs": [41.2, 25.4, 33.4], "lamH": 1.52, "lamA": 1.24}, {"salesDate": "2026-12-25", "code": "BD14", "type": "beidan", "match": "通德拉 vs 本菲卡B队", "probs": [4`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 36, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 828, "wdlHitRate": 48.91, "avgBrier": 0.6582, "newBiasUpdates": 0, "teamsLearned": 626, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
