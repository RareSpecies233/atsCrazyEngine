const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'];
const TORQUE = 'var(--c2)';
const POWER = 'var(--c1)';
const MUTED = 'var(--chart-text)';
const GRID = 'var(--chart-grid)';
const LINE = 'var(--chart-axis)';

let uid = 0;

export function color(i) { return COLORS[i % COLORS.length]; }

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function niceStep(raw) {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw));
  const f = raw / 10 ** exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

export function ticks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [min];
  const step = niceStep((max - min) / Math.max(2, count));
  const start = Math.ceil(min / step) * step;
  const out = [];
  for (let v = start; v <= max + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export function makeScales(w, h, pad, xDomain, yDomain, y2Domain) {
  const x = (v) => pad.l + ((v - xDomain[0]) / (xDomain[1] - xDomain[0] || 1)) * (w - pad.l - pad.r);
  const y = (v) => h - pad.b - ((v - yDomain[0]) / (yDomain[1] - yDomain[0] || 1)) * (h - pad.t - pad.b);
  const y2 = (v) => h - pad.b - ((v - y2Domain[0]) / (y2Domain[1] - y2Domain[0] || 1)) * (h - pad.t - pad.b);
  const invX = (px) => xDomain[0] + ((px - pad.l) / (w - pad.l - pad.r || 1)) * (xDomain[1] - xDomain[0]);
  const invY = (py) => yDomain[0] + ((h - pad.b - py) / (h - pad.t - pad.b || 1)) * (yDomain[1] - yDomain[0]);
  return { x, y, y2, invX, invY };
}

function pathOf(points, sx, sy) {
  if (!points || !points.length) return '';
  let d = '';
  points.forEach(([x, y], i) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    d += `${i ? 'L' : 'M'}${sx(x).toFixed(2)} ${sy(y).toFixed(2)}`;
  });
  return d;
}

function areaOf(points, sx, sy, baseY) {
  if (!points || points.length < 2) return '';
  const d = pathOf(points, sx, sy);
  const first = sx(points[0][0]);
  const last = sx(points[points.length - 1][0]);
  return `${d}L${last.toFixed(2)} ${baseY}L${first.toFixed(2)} ${baseY}Z`;
}

/**
 * Generic line chart.
 * series: {points, color, width, dash, area, axis, opacity}
 */
export function lineChart(o) {
  const w = o.w || 680;
  const h = o.h || 300;
  const pad = o.pad || { l: 46, r: 46, t: 16, b: 32 };
  const xDomain = o.xDomain || [0, 1];
  const yDomain = o.yDomain || [0, 1];
  const y2Domain = o.y2Domain || yDomain;
  const s = makeScales(w, h, pad, xDomain, yDomain, y2Domain);
  const id = 'g' + (++uid);
  const xT = o.xTicks || ticks(xDomain[0], xDomain[1], o.xTickCount || 6);
  const yT = o.yTicks || ticks(yDomain[0], yDomain[1], o.yTickCount || 5);
  const y2T = o.y2Ticks || (o.y2Domain ? ticks(y2Domain[0], y2Domain[1], 5) : []);
  const xf = o.xFormat || ((v) => String(Math.round(v)));
  const yf = o.yFormat || ((v) => String(Math.round(v)));
  const y2f = o.y2Format || ((v) => String(Math.round(v)));
  const series = o.series || [];

  let body = '';
  // grid + axes
  for (const t of xT) {
    const px = s.x(t);
    body += `<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${h - pad.b}" stroke="${GRID}"/>`;
    body += `<text x="${px.toFixed(1)}" y="${h - pad.b + 14}" fill="${MUTED}" font-size="10" text-anchor="middle" font-family="var(--mono)">${esc(xf(t))}</text>`;
  }
  for (const t of yT) {
    const py = s.y(t);
    body += `<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${w - pad.r}" y2="${py.toFixed(1)}" stroke="${GRID}"/>`;
    body += `<text x="${pad.l - 8}" y="${(py + 3).toFixed(1)}" fill="${MUTED}" font-size="10" text-anchor="end" font-family="var(--mono)">${esc(yf(t))}</text>`;
  }
  if (o.y2Domain) {
    for (const t of y2T) {
      const py = s.y2(t);
      body += `<text x="${w - pad.r + 8}" y="${(py + 3).toFixed(1)}" fill="${MUTED}" font-size="10" text-anchor="start" font-family="var(--mono)">${esc(y2f(t))}</text>`;
    }
  }
  body += `<line x1="${pad.l}" y1="${h - pad.b}" x2="${w - pad.r}" y2="${h - pad.b}" stroke="${LINE}"/>`;
  body += `<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${h - pad.b}" stroke="${LINE}"/>`;

  // reference lines
  for (const r of (o.refLines || [])) {
    if (r.x != null) {
      const px = s.x(r.x);
      body += `<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${h - pad.b}" stroke="${r.color || 'var(--red)'}" stroke-dasharray="4 4" stroke-width="1" stroke-opacity=".55"/>`;
      if (r.label) body += `<text x="${(px + 4).toFixed(1)}" y="${pad.t + 10}" fill="${r.color || 'var(--red)'}" font-size="9.5" font-family="var(--mono)">${esc(r.label)}</text>`;
    }
    if (r.y != null) {
      const py = s.y(r.y);
      body += `<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${w - pad.r}" y2="${py.toFixed(1)}" stroke="${r.color || 'var(--red)'}" stroke-dasharray="4 4" stroke-width="1" stroke-opacity=".5"/>`;
      if (r.label) body += `<text x="${w - pad.r - 4}" y="${(py - 4).toFixed(1)}" fill="${r.color || 'var(--red)'}" font-size="9.5" text-anchor="end" font-family="var(--mono)">${esc(r.label)}</text>`;
    }
  }

  // series
  series.forEach((ser, i) => {
    if (o.fillIds && ser.area) {
      body += `<defs><linearGradient id="${id}_${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ser.color}" stop-opacity="${ser.fillOpacity || 0.18}"/><stop offset="1" stop-color="${ser.color}" stop-opacity="0"/></linearGradient></defs>`;
    }
    const sy = ser.axis === 'right' ? s.y2 : s.y;
    if (ser.area) {
      body += `<path d="${areaOf(ser.points, s.x, sy, h - pad.b)}" fill="url(#${id}_${i})" stroke="none"/>`;
    }
    body += `<path d="${pathOf(ser.points, s.x, sy)}" fill="none" stroke="${ser.color}" stroke-width="${ser.width || 2}" stroke-dasharray="${ser.dash || ''}" opacity="${ser.opacity ?? 1}" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>`;
  });

  // cursor
  if (o.cursor && Number.isFinite(o.cursor.x)) {
    const px = s.x(o.cursor.x);
    body += `<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${h - pad.b}" stroke="${o.cursor.color || 'var(--accent)'}" stroke-width="1.2" opacity=".85"/>`;
    if (o.cursor.label) {
      const lx = Math.min(Math.max(px, pad.l + 34), w - pad.r - 34);
      body += `<rect x="${(lx - 30).toFixed(1)}" y="${pad.t - 2}" width="60" height="15" rx="4" fill="var(--surface)" stroke="${o.cursor.color || 'var(--accent)'}" stroke-opacity=".4"/>`;
      body += `<text x="${lx.toFixed(1)}" y="${pad.t + 9}" fill="${o.cursor.color || 'var(--accent)'}" font-size="9" text-anchor="middle" font-family="var(--mono)">${esc(o.cursor.label)}</text>`;
    }
  }

  body += o.overlays || '';
  const xLabel = o.xLabel ? `<text x="${(w / 2).toFixed(1)}" y="${h - 4}" fill="${MUTED}" font-size="10" text-anchor="middle">${esc(o.xLabel)}</text>` : '';
  const yLabel = o.yLabel ? `<text x="12" y="${pad.t + 6}" fill="${MUTED}" font-size="10">${esc(o.yLabel)}</text>` : '';
  const y2Label = o.y2Label ? `<text x="${w - 4}" y="${pad.t + 6}" fill="${MUTED}" font-size="10" text-anchor="end">${esc(o.y2Label)}</text>` : '';

  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img">${body}${xLabel}${yLabel}${y2Label}</svg>`;
}

export function engineChart(engine, cursorRpm, opts = {}) {
  const limit = Math.max(1, engine.rpm_limit || 1);
  const peak = Math.max(1, engine.torque || 1);
  const curve = (engine.torque_curve || []).slice().sort((a, b) => a[0] - b[0]);
  const torquePts = curve.map(([r, f]) => [r, peak * f]);
  const hpPts = curve.map(([r, f]) => {
    const t = peak * f;
    return [r, t * r * (Math.PI / 30) / 1000 * 1.34102];
  });
  const maxT = Math.max(1, ...torquePts.map((p) => p[1]));
  const maxHp = Math.max(1, ...hpPts.map((p) => p[1]));
  const pad = opts.pad || { l: 46, r: 46, t: 16, b: 30 };
  const w = opts.w || 720, h = opts.h || 320;
  const s = makeScales(w, h, pad, [0, limit], [0, maxT * 1.12], [0, maxHp * 1.12]);
  let overlays = '';
  curve.forEach(([r], i) => {
    const px = s.x(r);
    const py = s.y(peak * (curve[i][1] ?? 1));
    overlays += `<circle class="curve-pt" data-i="${i}" data-rpm="${r}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="var(--surface)" stroke="${TORQUE}" stroke-width="2" style="cursor:ns-resize"/>`;
  });
  if (cursorRpm && cursorRpm <= limit) {
    const px = s.x(cursorRpm);
    overlays += `<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${h - pad.b}" stroke="var(--accent)" stroke-width="1" opacity=".5" stroke-dasharray="3 4"/>`;
  }
  return lineChart({
    w, h, pad,
    xDomain: [0, limit],
    yDomain: [0, maxT * 1.12],
    y2Domain: [0, maxHp * 1.12],
    xLabel: 'rpm',
    yLabel: '扭矩 Nm',
    y2Label: '功率 hp',
    xTicks: ticks(0, limit, opts.xTickCount || 8),
    yTicks: ticks(0, maxT * 1.12, 5),
    y2Ticks: ticks(0, maxHp * 1.12, 5),
    refLines: [
      { x: engine.flat_torque_rpm || 0, color: 'var(--c2)', label: '平台' },
      { x: limit, color: 'var(--red)', label: '断油' },
    ],
    series: [
      { points: torquePts, color: TORQUE, width: 2.2, area: true, fillIds: true },
      { points: hpPts, color: POWER, width: 1.6, dash: '5 4', axis: 'right' },
    ],
    overlays,
  });
}

export function gearSpeedChart(sim, cursorRpm, opts = {}) {
  if (!sim?.ok) return '';
  const { gear_lines } = sim.coupled;
  const limit = sim.engine.rpm_limit || 9000;
  const maxSpeed = Math.max(10, ...gear_lines.map((g) => g.points.at(-1)?.[0] || 0));
  const series = gear_lines.map((g, i) => ({
    points: g.points, color: color(i), width: 1.9,
  }));
  return lineChart({
    w: opts.w || 700, h: opts.h || 300,
    pad: opts.pad || { l: 46, r: 16, t: 14, b: 30 },
    xDomain: [0, maxSpeed * 1.03],
    yDomain: [0, limit * 1.05],
    xLabel: '车速 km/h',
    yLabel: '转速 rpm',
    xTicks: ticks(0, maxSpeed * 1.03, opts.xTickCount || 7),
    yTicks: ticks(0, limit * 1.05, opts.yTickCount || 5),
    refLines: [{ y: sim.coupled.shift_rpm, color: 'var(--red)', label: '升档' }],
    cursor: cursorRpm ? { x: null, label: '' } : null,
    series,
  });
}

export function forceChart(sim, opts = {}) {
  if (!sim?.ok) return '';
  const { force_lines, drag_line, traction_limit_n } = sim.coupled;
  const maxSpeed = Math.max(10, ...force_lines.map((g) => g.points.at(-1)?.[0] || 0));
  const maxForce = Math.max(1000, ...force_lines.flatMap((g) => g.points.map((p) => p[1])), traction_limit_n);
  const series = force_lines.map((g, i) => ({
    points: g.points.map((p) => [p[0], p[1]]), color: color(i), width: 1.7,
  }));
  series.push({ points: drag_line, color: 'var(--red)', width: 2, dash: '6 4' });
  return lineChart({
    w: opts.w || 700, h: opts.h || 300,
    pad: opts.pad || { l: 48, r: 16, t: 14, b: 30 },
    xDomain: [0, maxSpeed * 1.03],
    yDomain: [0, maxForce * 1.08],
    xLabel: '车速 km/h',
    yLabel: '轮上驱动力 N',
    xTicks: ticks(0, maxSpeed * 1.03, opts.xTickCount || 7),
    yTicks: ticks(0, maxForce * 1.08, opts.yTickCount || 4),
    yFormat: (v) => (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : String(Math.round(v))),
    refLines: [{ y: traction_limit_n, color: 'var(--green)', label: '抓地极限' }],
    series,
  });
}

export function accelChart(sim, opts = {}) {
  if (!sim?.ok) return '';
  const pts = (sim.coupled.accel_points || []).map((p) => [p[0], p[1]]);
  if (!pts.length) return '';
  const maxSpeed = Math.max(10, ...pts.map((p) => p[0]));
  const maxA = Math.max(0.5, ...pts.map((p) => p[1]));
  return lineChart({
    w: opts.w || 700, h: opts.h || 240,
    pad: opts.pad || { l: 44, r: 16, t: 12, b: 28 },
    xDomain: [0, maxSpeed * 1.03],
    yDomain: [0, maxA * 1.15],
    xLabel: '车速 km/h',
    yLabel: '加速度 m/s²',
    xTicks: ticks(0, maxSpeed * 1.03, opts.xTickCount || 6),
    yTicks: ticks(0, maxA * 1.15, opts.yTickCount || 3),
    series: [{ points: pts, color: COLORS[2], width: 2, area: true, fillIds: true }],
  });
}

export function axleDiagram(powered, labels) {
  const n = powered.length;
  const w = 360, h = 110;
  const axles = [];
  const spread = n > 1 ? (w - 90) / (n - 1) : 0;
  for (let i = 0; i < n; i++) {
    const x = 45 + spread * i;
    const driven = !!powered[i];
    axles.push(`
      <line x1="${x}" y1="30" x2="${x}" y2="80" stroke="${driven ? 'var(--c2)' : 'var(--chart-axis)'}" stroke-width="3"/>
      <circle cx="${x}" cy="88" r="13" fill="${driven ? 'var(--accent-soft)' : 'var(--surface)'}" stroke="${driven ? 'var(--c2)' : 'var(--chart-axis)'}" stroke-width="2"/>
      <circle cx="${x}" cy="88" r="5" fill="${driven ? 'var(--c2)' : 'var(--dim)'}"/>
      <text x="${x}" y="76" fill="${driven ? 'var(--c2)' : 'var(--chart-text)'}" font-size="9" text-anchor="middle" font-family="var(--mono)">${labels?.[i] ?? (i === 0 ? '转向' : '驱动')}</text>
      ${driven ? `<path d="M${x} 104 l-4 -6 h8 Z" fill="var(--c2)"/>` : ''}
    `);
  }
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" style="max-height:118px">
    <rect x="20" y="24" width="${w - 40}" height="6" rx="3" fill="var(--border)"/>
    ${axles.join('')}
  </svg>`;
}

export function legend(items) {
  return `<div class="chart-legend">${items.map(([label, col, dash]) =>
    `<span><i style="background:${col};${dash ? 'opacity:.7' : ''}"></i>${esc(label)}</span>`).join('')}</div>`;
}
