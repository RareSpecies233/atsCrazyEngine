const HP = 1.34102;

export function interp(curve, rpm) {
  if (!curve || !curve.length) return 1;
  if (rpm <= curve[0][0]) return curve[0][1];
  if (rpm >= curve[curve.length - 1][0]) return curve[curve.length - 1][1];
  for (let i = 0; i < curve.length - 1; i++) {
    const [r0, f0] = curve[i];
    const [r1, f1] = curve[i + 1];
    if (rpm >= r0 && rpm <= r1) {
      const t = r1 === r0 ? 0 : (rpm - r0) / (r1 - r0);
      return f0 + (f1 - f0) * t;
    }
  }
  return curve[curve.length - 1][1];
}

export function peakOf(spec) {
  const limit = Math.max(1, Number(spec?.rpm_limit) || 1);
  const torque = Number(spec?.torque) || 0;
  const curve = (spec?.torque_curve || []).slice().sort((a, b) => a[0] - b[0]);
  let bestHp = 0;
  let bestRpm = 0;
  let maxFactor = 0;
  let flat = 0;
  const step = Math.max(10, limit / 240);
  for (let r = 0; r <= limit + 1e-9; r += step) {
    const f = interp(curve, r);
    const hp = torque * f * r * (Math.PI / 30) / 1000 * HP;
    if (hp > bestHp) { bestHp = hp; bestRpm = r; }
    if (f > maxFactor) maxFactor = f;
  }
  for (const [r, f] of curve) if (f >= maxFactor - 1e-9) flat = r;
  return { hp: bestHp, rpm: bestRpm, torque: torque * maxFactor, flat };
}

export function torqueForHp(hp, rpm) {
  return (hp / HP) * 1000 / (Math.max(1, rpm) * (Math.PI / 30));
}

export function evCurve(base, limit, step = 500) {
  base = Math.max(1, base);
  limit = Math.max(base + step, limit);
  const pts = [[0, 1]];
  let r = step;
  const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
  while (r < base - 1e-6) { pts.push([round(r), 1]); r += step; }
  pts.push([round(base), 1]);
  r = base + step;
  while (r < limit - 1e-6) { pts.push([round(r), round(base / r, 4)]); r += step; }
  pts.push([round(limit), round(base / limit, 4)]);
  return pts;
}
