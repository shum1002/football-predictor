# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-29 00:05:18`

- 版本一致性校验与对齐：`20261228-214`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-28 days=2 matches=4 beidan=43 results=18

[warn] sporttery 官方接口核验跳过: HTTP Error 567: Unknown Status
[carry] 结转未开赛旧场次 3 场`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 198 matches (26 live), 55,894 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-29", "code": "周二001", "type": "jingcai", "match": "墨尔本胜利 vs 惠灵顿凤凰", "probs": [25.6, 25.4, 49.0], "lamH": 0.43, "lamA": 2.18}], "scored": [], "skipped": [], "changed": true}`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 1, "genSkipped": [], "scored": 1, "changed": true, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 1043, "wdlHitRate": 47.84, "avgBrier": 0.6565, "newBiasUpdates": 1, "teamsLearned": 697, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
