# -*- coding: utf-8 -*-
"""SII (SCS definition format) parsing and byte-preserving in-place patching.

The parser never regenerates a file.  Only the value of a property that is
actually changed is rewritten, so comments, unknown properties, ``@include``
lines, indentation and CRLF line endings survive.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

DECL_RE = re.compile(
    r'^(?P<indent>[ \t]*)(?P<key>[A-Za-z_][A-Za-z0-9_]*)'
    r'[ \t]*:[ \t]*(?P<val>[^\s{}]+)[ \t]*$'
)
PROP_RE = re.compile(
    r'^(?P<indent>[ \t]*)(?P<key>[A-Za-z_][A-Za-z0-9_]*)'
    r'(?P<idx>\[[^\]]*\])?[ \t]*:[ \t]*(?P<val>.*?)[ \t]*$'
)


def decode(data: bytes) -> str:
    if data.startswith(b'\xef\xbb\xbf'):
        data = data[3:]
    return data.decode('utf-8', errors='replace')


def encode(text: str) -> bytes:
    return text.encode('utf-8')


def is_quoted(v: str) -> bool:
    v = v.strip()
    return len(v) >= 2 and v[0] == '"' and v[-1] == '"'


def unquote(v: str) -> str:
    v = v.strip()
    return v[1:-1] if is_quoted(v) else v


def quote(v: str) -> str:
    return '"%s"' % str(v).replace('"', "'")


def fmt_num(v: float, dec: int = 3) -> str:
    v = float(v)
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    s = ('%.*f' % (dec, v)).rstrip('0').rstrip('.')
    return s if s not in ('', '-') else '0'


@dataclass
class Prop:
    key: str
    raw_key: str
    index: str
    is_array: bool
    value: str
    quoted: bool
    line_no: int
    indent: str
    eol: str = ''

    @property
    def prop_key(self) -> str:
        return f'{self.key}[{self.index}]' if self.is_array else self.key


@dataclass
class Unit:
    type: str
    name: str
    decl_line: int
    body_open: int
    body_close: int
    props: list[Prop] = field(default_factory=list)

    def get(self, key: str, default: str | None = None) -> str | None:
        key = key.lower()
        for p in self.props:
            if p.prop_key == key:
                return p.value
        for p in self.props:
            if p.key == key:
                return p.value
        return default

    def get_all(self, key: str) -> list[str]:
        key = key.lower()
        return [p.value for p in self.props if p.key == key and p.is_array]

    def get_number(self, key: str, default: float = 0.0) -> float:
        v = self.get(key)
        try:
            return float(v) if v is not None else default
        except (TypeError, ValueError):
            return default

    def has(self, key: str) -> bool:
        return self.get(key) is not None

    def family(self, key: str) -> list[Prop]:
        key = key.lower()
        return [p for p in self.props if p.key == key]


def _strip_cr(line: str) -> str:
    return line[:-1] if line.endswith('\r') else line


class SiiDoc:
    def __init__(self, text: str, path: str = ''):
        self.path = path
        self.text = text
        self.lines: list[str] = text.split('\n')
        self.eol = '\r' if '\r\n' in text else ''
        self.units: list[Unit] = []
        self._parse()

    def _parse(self) -> None:
        lines = self.lines
        self.units = []
        i, n, seen_root = 0, len(lines), False
        while i < n:
            raw = _strip_cr(lines[i])
            st = raw.strip()
            if not seen_root:
                if st.startswith('SiiNunit'):
                    seen_root = True
                i += 1
                continue
            m = DECL_RE.match(raw)
            if m and not st.startswith('#'):
                unit = self._read_unit(i, m.group('key'), m.group('val'))
                self.units.append(unit)
                i = unit.body_close + 1
                continue
            i += 1

    def _read_unit(self, decl: int, utype: str, uname: str) -> Unit:
        lines = self.lines
        n = len(lines)
        j = decl + 1
        while j < n and not _strip_cr(lines[j]).strip().startswith('{'):
            j += 1
        unit = Unit(type=utype, name=uname, decl_line=decl, body_open=j, body_close=j + 1)
        depth = 1
        k = j + 1
        while k < n:
            raw = _strip_cr(lines[k])
            st = raw.strip()
            if st.startswith('{'):
                depth += 1
            elif st.startswith('}'):
                depth -= 1
                if depth == 0:
                    unit.body_close = k
                    return unit
            elif depth == 1 and st and not st.startswith('#') and not st.startswith('@'):
                pm = PROP_RE.match(raw)
                if pm:
                    idx_literal = pm.group('idx') or ''
                    unit.props.append(Prop(
                        key=pm.group('key').lower(),
                        raw_key=pm.group('key'),
                        index=idx_literal[1:-1] if idx_literal else '',
                        is_array=bool(idx_literal),
                        value=unquote(pm.group('val')),
                        quoted=is_quoted(pm.group('val')),
                        line_no=k,
                        indent=pm.group('indent'),
                        eol='\r' if lines[k].endswith('\r') else '',
                    ))
            k += 1
        unit.body_close = n - 1
        return unit

    def unit(self, name: str) -> Unit | None:
        for u in self.units:
            if u.name == name:
                return u
        return None

    def units_of_type(self, utype: str) -> list[Unit]:
        return [u for u in self.units if u.type == utype]

    def apply(self, unit_name: str, changes: dict) -> None:
        unit = self.unit(unit_name)
        if unit is None:
            raise KeyError(f'unit {unit_name!r} not found in {self.path!r}')
        self._apply(unit, changes)
        self.text = '\n'.join(self.lines)
        self.lines = self.text.split('\n')
        self._parse()

    def _apply(self, unit: Unit, changes: dict) -> None:
        lines = self.lines
        ops: list[tuple[int, int, list[str] | None, list[Prop]]] = []
        inserts: list[list[str]] = []
        for key, val in changes.items():
            family = key.split('[')[0].lower()
            props = unit.family(family)
            if isinstance(val, (list, tuple)):
                values: list[str] | None = [str(v) for v in val]
            elif val is None:
                values = None
            else:
                values = [str(val)]
            if props:
                ops.append((props[0].line_no, props[-1].line_no, values, props))
            elif values is not None:
                inserts.append(_render_lines(family, [], values,
                                             indent=_guess_indent(unit), eol=self.eol))
        for start, end, values, props in sorted(ops, key=lambda o: -o[0]):
            if values is None:
                del lines[start:end + 1]
            else:
                lines[start:end + 1] = _render_lines(props[0].raw_key, props, values)
        if inserts:
            flat = [l for block in inserts for l in block]
            anchor = unit.body_close
            lines[anchor:anchor] = flat


def _guess_indent(unit: Unit) -> str:
    for p in unit.props:
        if p.indent:
            return p.indent
    return '\t'


def _render_lines(family: str, props: list[Prop], values: list[str],
                  indent: str | None = None, eol: str = '') -> list[str]:
    out: list[str] = []
    for i, value in enumerate(values):
        if i < len(props):
            p = props[i]
            idx_part = f'[{p.index}]' if p.is_array else ''
            out.append(f'{p.indent}{p.raw_key}{idx_part}: {value}{p.eol}')
        elif props:
            p = props[-1]
            if p.is_array and p.index.isdigit():
                next_i = int(p.index) + (i - len(props) + 1)
                out.append(f'{p.indent}{p.raw_key}[{next_i}]: {value}{p.eol}')
            else:
                out.append(f'{p.indent}{p.raw_key}[{p.index}]: {value}{p.eol}' if p.is_array
                           else f'{p.indent}{p.raw_key}: {value}{p.eol}')
        else:
            assert indent is not None
            out.append(f'{indent}{family}[]: {value}{eol}' if family.startswith('info')
                       else f'{indent}{family}: {value}{eol}')
    return out


def parse_text(text: str, path: str = '') -> SiiDoc:
    return SiiDoc(text, path)


def parse_file(path: str) -> SiiDoc:
    with open(path, 'rb') as f:
        return SiiDoc(decode(f.read()), path)
