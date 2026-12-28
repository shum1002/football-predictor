"""离线回归：python -B scripts/test_forecasts.py（依赖与 AETHER 相同）。"""
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import aether_foot_model as a
import gen_predictions as legacy


class ForecastTests(unittest.TestCase):
    def test_cross_year_and_offsets(self):
        ts = a.kickoff_ts({'salesDate': '2025-12-31', 'kickoff': '01-01 00:05'})
        self.assertEqual(ts, a.parse_date_ts('2025-12-31T16:05:00Z'))
        self.assertEqual(ts, a.parse_date_ts(ts * 1000))
        self.assertEqual(a.kickoff_ts({'kickoff': '12-12 02:21'}), 0)

    def test_fixture_types_and_market(self):
        match = dict(home='A', away='B', league='L', code='A1', kickoff='01-01 14:00', score={'0:0': 7})
        bd = dict(match, code='22', kickoff='01-01 13:50', score=None)
        schedule = dict(salesDate='2025-01-01', matches=[match, match], beidan=[bd, dict(bd, code='23', score='1:0')],
                        upcomingDays=[dict(salesDate='2025-01-02', matches=[dict(match, kickoff='01-02 14:00')])])
        rows = list(a.scheduled_fixtures(schedule, a.parse_date_ts('2025-01-01 12:00')))
        self.assertEqual(len(rows), 3)
        self.assertEqual(len(list(a.scheduled_fixtures(schedule, a.parse_date_ts('2025-01-01 14:00')))), 1)
        self.assertIs(a.paired_jingcai(rows[1], rows, a.TeamAliasResolver()), rows[0])
        self.assertIs(a.paired_jingcai(rows[1], rows + [rows[0]], a.TeamAliasResolver()), rows[1])
        self.assertIsNone(a.shin_devig([None, None, None]))
        self.assertIsNone(a.valid_odds([2, 3, float('nan')]))

    def test_delayed_result_not_seen(self):
        t = a.parse_date_ts('2024-01-01 08:00')
        engine = a.AETHERFootEngine(Path(__file__).parent.parent)
        rows = [a.MatchRecord(t, 'L', 'a', 'b', 2, 1, known_ts=t+90000),
                a.MatchRecord(t+86400, 'L', 'c', 'd', 0, 0),
                a.MatchRecord(t+172800, 'L', 'e', 'f', 0, 1)]
        observed = []
        engine.fit_full(rows, on_day=lambda *_: observed.append('a' in engine.glicko.ratings))
        self.assertEqual(observed, [False, False, True])

    def test_scored_log(self):
        e = a.AETHERFootEngine(Path(__file__).parent.parent)
        x = dict(salesDate='2024-01-01', kickoff='01-01 21:00', ts='2024-01-01 19:30',
                 scored=True, actualScore='2:0', home='A', away='B', scoredAt='2024-01-01 23:40', probs=[60,20,20])
        data = [x, dict(x, code='BD1'), dict(x, home='C', ts='2024-01-01 21:00'),
                dict(x, away='D', probs=[1,1,1]), dict(x, salesDate='2024-01-09', kickoff='01-09 21:00',
                    ts='2024-01-09 16:00', scoredAt='2024-01-10 00:00')]
        with patch.object(e, '_load_json', return_value={'entries':data}):
            self.assertEqual(len(e.scored_log()), 2)

    def test_calibration(self):
        for h, v in [(1.65,1.1), (.15,4.2), (2,2), (0,0)]:
            raw = legacy.predict(h,v,0,cal_s=.60)
            fixed = legacy.predict(h,v,0,cal_s=.60,post_cal={'t':.4,'d':-.184,'a':-.106})
            self.assertAlmostEqual(sum(fixed[k] for k in ('hw','dr','aw')), 1)
            for i, k in enumerate(('hw','dr','aw')):
                self.assertAlmostEqual(fixed[k],fixed['rq'][k])
                self.assertAlmostEqual(fixed['rawProbs'][i],raw[k])

    def test_weight_promotion_and_rollback(self):
        import json
        import tempfile
        # 临时目录仅在测试运行期存在，退出自动清理。
        with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp:
            root = Path(tmp)
            prior = dict(dc_hawkes=.45, glicko=.35, tabular=.2)
            candidate = dict(dc_hawkes=.35, glicko=.45, tabular=.2)
            result = dict(passed=True, train_n=110, validation_n=99, before_weights=prior,
                          candidate_weights=candidate, brier_before=.635, brier_after=.630,
                          rps_before=.224, rps_after=.221)
            a.publish_weights(root, result, None)
            self.assertFalse(list(root.iterdir()))
            result.update(validation_n=100, brier_after=.634)
            a.publish_weights(root, result, None)
            self.assertFalse(list(root.iterdir()))
            result.update(brier_after=.63)
            a.publish_weights(root, result, None)
            self.assertEqual(json.loads((root/'aether_meta_weights.json').read_text(encoding='utf-8'))['weights'], candidate)
            self.assertEqual(json.loads((root/'model_params_changelog.json').read_text(encoding='utf-8'))[-1]['before'], prior)
            self.assertTrue(result['updated'])

    def test_holdout_has_no_future_scores(self):
        p = np.eye(3)
        rows = [(i, 9999, i%3, p, .6) for i in range(250)]
        report = a.assess_weights(rows)
        self.assertFalse(report['updated'])
        self.assertEqual(report['train_n'], 0)
        self.assertEqual(report['validation_n'], 100)


if __name__ == '__main__':
    unittest.main()
