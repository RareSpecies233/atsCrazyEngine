# -*- coding: utf-8 -*-
"""Unit tests for the core (no game install required)."""
from __future__ import annotations

import os
import unittest

from kpstudio import catalog, model as M, project as P, sii

SAMPLE = (
    'SiiNunit\r\n{\r\n'
    'accessory_engine_data : demo.truck.engine\r\n{\r\n'
    '\tname: "Demo"\r\n'
    '\ttorque: 3250\r\n'
    '\ttorque_curve[]: (0, 1)\r\n'
    '\ttorque_curve[]: (4000, 1)\r\n'
    '\ttorque_curve[]: (9000, 0.4444)\r\n'
    '\tinfo[]: "1643 @@hp@@"\r\n'
    '# keep this comment\r\n'
    '@include "sound.sui"\r\n'
    '}\r\n}\r\n'
)


class SiiTests(unittest.TestCase):
    def test_roundtrip_preserves_bytes(self):
        doc = sii.SiiDoc(SAMPLE, 'demo.sii')
        self.assertEqual('\n'.join(doc.lines), SAMPLE)

    def test_apply_only_changes_requested_properties(self):
        doc = sii.SiiDoc(SAMPLE, 'demo.sii')
        doc.apply('demo.truck.engine', {'torque': '4000', 'name': sii.quote('Tuned')})
        text = doc.text
        self.assertIn('\ttorque: 4000', text)
        self.assertIn('\tname: "Tuned"', text)
        self.assertIn('# keep this comment', text)
        self.assertIn('@include "sound.sui"', text)
        self.assertEqual(text.count('\n'), SAMPLE.count('\n'))

    def test_array_family_replacement(self):
        doc = sii.SiiDoc(SAMPLE, 'demo.sii')
        doc.apply('demo.truck.engine', {'torque_curve': ['(0, 1)', '(4000, 0.9)']})
        vals = [p.value for p in doc.unit('demo.truck.engine').family('torque_curve')]
        self.assertEqual(vals, ['(0, 1)', '(4000, 0.9)'])

    def test_quote_and_numbers(self):
        self.assertEqual(sii.fmt_num(3.0), '3')
        self.assertEqual(sii.fmt_num(3.14159, 2), '3.14')
        self.assertEqual(sii.unquote('"abc"'), 'abc')


class PhysicsTests(unittest.TestCase):
    ENGINE = {
        'torque': 7121,
        'torque_curve': [[0, 1], [4000, 1], [9000, 0.444]],
        'rpm_limit': 9000,
        'rpm_idle': 0,
        'name': 'EV',
    }
    TRANS = {
        'ratios_forward': [2.145, 1.129, 0.778, 0.537],
        'differential_ratio': 9.84,
        'ratios_reverse': [-5.0],
        'names': ['C', 'D1', 'D2', 'OD'],
    }

    def test_simulation_gearing_top_speed(self):
        sim = M.simulate(self.ENGINE, self.TRANS, None)
        self.assertTrue(sim['ok'])
        perf = sim['coupled']['performance']
        self.assertAlmostEqual(perf['top_speed_gearing_kmh'], 320.0, delta=2.0)
        self.assertGreater(perf['zero_to_100_s'], 3.0)
        self.assertLess(perf['zero_to_100_s'], 12.0)
        self.assertGreater(perf['grade_percent'], 10.0)

    def test_traction_limit_moves_with_axles(self):
        a = M.traction_limit_n({'mass': 36000, 'mu': 0.8, 'driven_axles': 2, 'total_axles': 3})
        b = M.traction_limit_n({'mass': 36000, 'mu': 0.8, 'driven_axles': 3, 'total_axles': 3})
        self.assertGreater(b, a)

    def test_ev_curve_shape(self):
        curve = M.make_ev_curve(4000, 9000)
        self.assertEqual(curve[0], (0.0, 1.0))
        self.assertEqual(curve[len(curve) - 1][0], 9000.0)
        self.assertAlmostEqual(curve[len(curve) - 1][1], round(4000 / 9000, 4), places=4)


class ProjectTests(unittest.TestCase):
    def test_save_and_load(self):
        p = P.new_project({'id': 'x', 'label': 'Demo', 'path': 'C:/demo', 'kind': 'folder'}, None, '_unittest')
        p['engines'] = {'e1': {'torque': 4000}}
        p['chassis']['trucks']['demo.truck'] = {'enabled': True, 'mode': '6x6'}
        P.save(p, '_unittest')
        try:
            loaded = P.load('_unittest')
            self.assertEqual(loaded['engines']['e1']['torque'], 4000)
            self.assertEqual(loaded['chassis']['trucks']['demo.truck']['mode'], '6x6')
            self.assertEqual(loaded['name'], '_unittest')
        finally:
            P.delete('_unittest')

    def test_normalize_fills_defaults(self):
        p = P.normalize({})
        self.assertEqual(p['export']['mode'], 'override')
        self.assertIn('engines', p)
        self.assertIn('trucks', p['chassis'])


class CatalogTests(unittest.TestCase):
    def test_generated_6x6_has_three_driven_axles(self):
        if not os.path.isfile(catalog.paths.CHASSIS_CATALOG):
            self.skipTest('catalog not built')
        trucks = catalog.trucks()
        self.assertGreaterEqual(len(trucks), 1)
        gen = catalog.generate(trucks[0], '6x6')
        self.assertEqual(gen['powered'], [True] * gen['axles'])
        self.assertEqual(gen['text'].count('{'), gen['text'].count('}'))
        self.assertIn('accessory_chassis_data', gen['text'])

    def test_6x4_keeps_rear_drive_only(self):
        if not os.path.isfile(catalog.paths.CHASSIS_CATALOG):
            self.skipTest('catalog not built')
        gen = catalog.generate(catalog.trucks()[0], '6x4')
        self.assertFalse(gen['powered'][0])
        self.assertTrue(all(gen['powered'][1:]))


if __name__ == '__main__':
    unittest.main()
