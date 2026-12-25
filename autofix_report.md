# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-26 01:34:19`

- 版本一致性校验与对齐：`20261225-210`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-26 days=2 matches=13 beidan=97 results=15

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 203 matches (1 live), 55,292 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-26", "code": "BD12", "type": "beidan", "match": "林肯城 vs 西布罗姆维奇", "probs": [35.8, 27.4, 36.8], "lamH": 0.85, "lamA": 1.14}, {"salesDate": "2026-12-26", "code": "BD13", "type": "beidan", "match": "朴茨茅斯 vs 沃特福德", "probs": [42.8, 25.2, 32.0], "lamH": 1.69, "lamA": 1.17}, {"salesDate": "2026-12-26", "code": "BD14", "type": "beidan", "match": "普雷斯顿 vs 德比郡", "probs":`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 15, "genSkipped": [], "scored": 0, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 913, "wdlHitRate": 48.85, "avgBrier": 0.6532, "newBiasUpdates": 0, "teamsLearned": 669, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
