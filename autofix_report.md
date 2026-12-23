# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-24 00:27:01`

- 版本一致性校验与对齐：`20261223-205`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：⚠️ `[warn] 500 主赛程页未解析到在售场次，切足彩网备用源
[fatal] 足彩网备用源也失败: 足彩网主页未解析到在售场次，退出不写文件`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote /home/runner/work/football-predictor/football-predictor/live_now.json: 184 matches (3 live), 51,965 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-24", "code": "BD8", "type": "beidan", "match": "OFI克里特 vs 特里波利斯", "probs": [42.5, 25.1, 32.4], "lamH": 1.68, "lamA": 1.21}, {"salesDate": "2026-12-24", "code": "BD9", "type": "beidan", "match": "基菲萨 vs 卡拉马塔", "probs": [41.2, 25.4, 33.4], "lamH": 1.52, "lamA": 1.24}, {"salesDate": "2026-12-24", "code": "BD11", "type": "beidan", "match": "波尔蒂芒人 vs 路西塔尼亚", "probs`
- 每小时刷新全量48h预测与赛果评分：✅ `{"generated": 0, "genSkipped": [], "scored": 0, "changed": false, "slugs": 57}`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 826, "wdlHitRate": 49.03, "avgBrier": 0.6579, "newBiasUpdates": 0, "teamsLearned": 626, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：✅ PASS
