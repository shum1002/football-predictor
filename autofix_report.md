# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-30 06:38:29`

- 版本一致性校验与对齐：`20261229-215`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-30 days=1 matches=8 beidan=58 results=20

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 221 matches (10 live), 61,314 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [], "scored": [{"salesDate": "2026-12-29", "code": "BD10", "score": "4:2"}, {"salesDate": "2026-12-29", "code": "BD11", "score": "1:0"}, {"salesDate": "2026-12-29", "code": "BD13", "score": "0:0"}, {"salesDate": "2026-12-29", "code": "BD14", "score": "0:6"}, {"salesDate": "2026-12-29", "code": "BD16", "score": "4:1"}, {"salesDate": "2026-12-29", "code": "BD18", "score": "2:1"}, {"sal`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 26, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1108, "wdlHitRate": 47.83, "avgBrier": 0.6559, "newBiasUpdates": 55, "teamsLearned": 701, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
