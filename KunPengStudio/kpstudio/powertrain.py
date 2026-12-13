# -*- coding: utf-8 -*-
"""Load a mod package into a powertrain model the studio can edit."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

from . import model as M
from . import sii
from .source import ModSource

ENGINE_TYPE = 'accessory_engine_data'
TRANS_TYPE = 'accessory_transmission_data'
NAMES_TYPE = 'transmission_names'


def _nums(props: list[sii.Prop]) -> list[float]:
    out = []
    for p in sorted(props, key=lambda p: int(p.index) if p.index.isdigit() else 0):
        try:
            out.append(float(p.value))
        except ValueError:
            pass
    return out


def _range_pair(unit: sii.Unit, key: str) -> tuple[float, float] | None:
    v = unit.get(key)
    if not v:
        return None
    nums = re.findall(r'-?\d+(?:\.\d+)?', v)
    if len(nums) >= 2:
        return float(nums[0]), float(nums[1])
    return None


def _curve_of(unit: sii.Unit) -> list[tuple[float, float]]:
    out = []
    for item in unit.get_all('torque_curve'):
        nums = re.findall(r'-?\d+(?:\.\d+)?', item)
        if len(nums) >= 2:
            out.append((float(nums[0]), float(nums[1])))
    return sorted(out, key=lambda p: p[0])


@dataclass
class EngineInstance:
    truck: str
    relpath: str
    doc: sii.SiiDoc
    unit: sii.Unit
    data: dict = field(default_factory=dict)


@dataclass
class TransmissionInstance:
    truck: str
    relpath: str
    doc: sii.SiiDoc
    unit: sii.Unit
    names_unit: sii.Unit | None = None
    data: dict = field(default_factory=dict)


@dataclass
class EngineVariant:
    key: str
    instances: list[EngineInstance] = field(default_factory=list)

    @property
    def sample(self) -> EngineInstance:
        return self.instances[0]

    def json(self) -> dict:
        d = dict(self.sample.data)
        d['key'] = self.key
        d['trucks'] = [i.truck for i in self.instances]
        d['instance_count'] = len(self.instances)
        d['paired_transmissions'] = sorted({i.data.get('paired_transmission', '')
                                            for i in self.instances
                                            if i.data.get('paired_transmission')})
        return d


@dataclass
class TransmissionVariant:
    key: str
    instances: list[TransmissionInstance] = field(default_factory=list)

    @property
    def sample(self) -> TransmissionInstance:
        return self.instances[0]

    def json(self) -> dict:
        d = dict(self.sample.data)
        d['key'] = self.key
        d['trucks'] = [i.truck for i in self.instances]
        d['instance_count'] = len(self.instances)
        return d


@dataclass
class ModModel:
    source: ModSource
    engines: dict[str, EngineVariant] = field(default_factory=dict)
    transmissions: dict[str, TransmissionVariant] = field(default_factory=dict)
    trucks: list[str] = field(default_factory=list)
    fingerprint: str = ''

    @staticmethod
    def load(source: ModSource) -> 'ModModel':
        mm = ModModel(source=source)
        edefs = source.engine_defs()
        tdefs = source.transmission_defs()
        mm.trucks = sorted(set(edefs) | set(tdefs))
        mm.fingerprint = source.fingerprint()
        for truck, paths in sorted(edefs.items()):
            for rel in sorted(paths):
                try:
                    doc = sii.SiiDoc(source.read_text(rel), rel)
                except Exception:
                    continue
                for unit in doc.units_of_type(ENGINE_TYPE):
                    inst = EngineInstance(truck=truck, relpath=rel, doc=doc, unit=unit)
                    inst.data = _engine_data(inst)
                    key = os.path.splitext(os.path.basename(rel))[0]
                    mm.engines.setdefault(key, EngineVariant(key)).instances.append(inst)
        for truck, paths in sorted(tdefs.items()):
            for rel in sorted(paths):
                try:
                    doc = sii.SiiDoc(source.read_text(rel), rel)
                except Exception:
                    continue
                for unit in doc.units_of_type(TRANS_TYPE):
                    names_unit = next(iter(doc.units_of_type(NAMES_TYPE)), None)
                    inst = TransmissionInstance(truck=truck, relpath=rel, doc=doc,
                                                unit=unit, names_unit=names_unit)
                    inst.data = _trans_data(inst)
                    key = os.path.splitext(os.path.basename(rel))[0]
                    mm.transmissions.setdefault(key, TransmissionVariant(key)).instances.append(inst)
        return mm

    def json(self) -> dict:
        used_by: dict[str, list[str]] = {}
        for ekey, ev in self.engines.items():
            for inst in ev.instances:
                pk = inst.data.get('paired_transmission')
                if pk:
                    used_by.setdefault(pk, []).append(ekey)
        engines = [v.json() for _k, v in sorted(self.engines.items())]
        trans = []
        for k, v in sorted(self.transmissions.items()):
            j = v.json()
            j['used_by_engines'] = sorted(set(used_by.get(k, [])))
            trans.append(j)
        vehicles: dict[str, dict] = {}
        for truck in self.trucks:
            vehicles[truck] = {
                'engines': sorted({os.path.splitext(os.path.basename(i.relpath))[0]
                                   for v in self.engines.values() for i in v.instances
                                   if i.truck == truck}),
                'transmissions': sorted({os.path.splitext(os.path.basename(i.relpath))[0]
                                         for v in self.transmissions.values() for i in v.instances
                                         if i.truck == truck}),
            }
        return {
            'source': self.source.to_json(),
            'fingerprint': self.fingerprint,
            'trucks': self.trucks,
            'engines': engines,
            'transmissions': trans,
            'vehicles': vehicles,
            'defaults': dict(M.DEFAULT_VEHICLE),
        }

    def engine(self, key: str) -> EngineVariant | None:
        return self.engines.get(key)

    def transmission(self, key: str) -> TransmissionVariant | None:
        return self.transmissions.get(key)

    def engine_spec(self, key: str) -> dict | None:
        var = self.engines.get(key)
        return dict(var.sample.data) if var else None

    def transmission_spec(self, key: str) -> dict | None:
        var = self.transmissions.get(key)
        return dict(var.sample.data) if var else None


def _engine_data(inst: EngineInstance) -> dict:
    u = inst.unit
    torque = u.get_number('torque', 0.0)
    curve = _curve_of(u)
    rpm_limit = u.get_number('rpm_limit', 2500.0)
    stats = M.peak_stats(torque, curve, rpm_limit)
    defaults = u.get_all('defaults')
    paired = ''
    if defaults:
        paired = os.path.splitext(os.path.basename(defaults[0].replace('\\', '/')))[0]
    return {
        'unit_name': u.name,
        'name': u.get('name', ''),
        'type': (u.get('type') or 'diesel').lower(),
        'is_electric': (u.get('type') or '').lower() == 'electric',
        'price': u.get('price', ''),
        'unlock': u.get('unlock', ''),
        'icon': u.get('icon', ''),
        'part_type': u.get('part_type', ''),
        'info': u.get_all('info'),
        'torque': torque,
        'torque_curve': [list(p) for p in curve],
        'rpm_idle': u.get_number('rpm_idle', 0.0),
        'rpm_limit': rpm_limit,
        'rpm_limit_neutral': u.get_number('rpm_limit_neutral', 0.0),
        'rpm_range_low_gear': _range_pair(u, 'rpm_range_low_gear'),
        'rpm_range_high_gear': _range_pair(u, 'rpm_range_high_gear'),
        'rpm_range_power': _range_pair(u, 'rpm_range_power'),
        'engine_aspiration': u.get('engine_aspiration', ''),
        'consumption_coef': u.get('consumption_coef', ''),
        'volume': u.get_number('volume', 0.0),
        'resistance_torque': u.get_number('resistance_torque', 0.0),
        'engine_brake': u.get_number('engine_brake', 0.0),
        'engine_brake_positions': u.get_number('engine_brake_positions', 0.0),
        'engine_brake_downshift': u.get_number('engine_brake_downshift', 0.0),
        'adblue_consumption': u.get_number('adblue_consumption', 0.0),
        'defaults': defaults,
        'paired_transmission': paired,
        'conflict_with': u.get_all('conflict_with'),
        'peak_hp': round(stats['peak_hp'], 1),
        'peak_kw': round(stats['peak_kw'], 1),
        'peak_torque_nm': round(stats['peak_torque_nm'], 1),
        'peak_power_rpm': round(stats['peak_power_rpm']),
        'flat_torque_rpm': round(stats['flat_torque_rpm']),
        'relpath': inst.relpath,
        'truck': inst.truck,
    }


def _trans_data(inst: TransmissionInstance) -> dict:
    u = inst.unit
    names: list[str] = []
    if inst.names_unit is not None:
        for p in sorted(inst.names_unit.family('forward'),
                        key=lambda p: int(p.index) if p.index.isdigit() else 0):
            names.append(p.value)
    return {
        'unit_name': u.name,
        'name': u.get('name', ''),
        'price': u.get('price', ''),
        'unlock': u.get('unlock', ''),
        'icon': u.get('icon', ''),
        'part_type': u.get('part_type', ''),
        'differential_ratio': u.get_number('differential_ratio', 1.0),
        'stall_torque_ratio': u.get_number('stall_torque_ratio', 0.0),
        'retarder': u.get_number('retarder', 0.0),
        'ratios_forward': _nums(u.family('ratios_forward')),
        'ratios_reverse': _nums(u.family('ratios_reverse')),
        'crawls': int(u.get_number('crawls', 0)),
        'names': names,
        'has_retarder': u.has('retarder'),
        'relpath': inst.relpath,
        'truck': inst.truck,
    }
