# 每小时全站自动巡检与修复报告

- 巡检时间（北京时间）：`2026-12-12 17:57:36`

- 版本一致性校验与对齐：`20261212-181`
- JSON 缓存结构检查与修复：全部完好
- 同步 matches.json（竞足+北单）：✅ `updated: salesDate=2026-12-12 days=3 matches=41 beidan=224 results=27`
- 同步 live_now.json（3日赛程+赛果）：✅ `Wrote C:\Users\Y\.gemini\antigravity\scratch\football-predictor\live_now.json: 345 matches (2 live), 107,716 bytes`
- 每小时刷新竞足+北单3日预测与赛果评分：✅ `{"generated": [{"salesDate": "2026-12-12", "code": "BD54", "type": "beidan", "match": "费伦斯 vs 莱里亚", "probs": [44.5, 21.2, 34.4], "lamH": 1.52, "lamA": 1.24}, {"salesDate": "2026-12-12", "code": "BD55", "type": "beidan", "match": "柏林赫塔 vs 达姆施塔特", "probs": [44.5, 21.2, 34.4], "lamH": 1.52, "lamA": 1.24}, {"salesDate": "2026-12-12", "code": "BD56", "type": "beidan", "match": "荷尔斯泰因 vs 汉诺威96", "probs"`
- 每小时刷新全量48h预测与赛果评分：⚠️ `Command '['C:\\Users\\Y\\AppData\\Local\\Programs\\Python\\Python39\\python.exe', 'scripts/gen_live_predictions.py']' timed out after 180 seconds`
- 公开预测模型检索与 Brier/偏置自学习优化：✅ `{"totalScored": 116, "wdlHitRate": 40.52, "avgBrier": 0.7762, "newBiasUpdates": 2, "teamsLearned": 203, "optImproved": false, "calS": 0.6, "publicReposFound": 12}`
- 全站语法与锁死核心规则门禁：⏭️ 本机未安装 node（CI Ubuntu 环境强制执行）
