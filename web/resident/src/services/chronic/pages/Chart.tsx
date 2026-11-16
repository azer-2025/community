import type { Kind, Point } from '../api';

const W = 340;
const H = 200;
const L = 34;
const R = 10;
const T = 12;
const B = 26;
const DAY = 86_400_000;

/** 每种指标的参考虚线：血压 140/90（高血压线），血糖 7.0（空腹偏高线），心率 60、100 */
const REFS: Record<Kind, { v: number; label: string }[]> = {
  bp: [
    { v: 140, label: '140' },
    { v: 90, label: '90' },
  ],
  glucose: [{ v: 7, label: '7.0' }],
  hr: [
    { v: 100, label: '100' },
    { v: 60, label: '60' },
  ],
  weight: [],
};

function niceTicks(lo: number, hi: number) {
  const span = hi - lo || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const out = [];
  for (let v = start; v <= hi + step / 2; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/**
 * 趋势折线（自己画 SVG，不加图表库，D-133）：横轴按时间，从 start 那天 0 点到 end 那天 24 点；
 * 血压画高压、低压两条线，其他一条；异常（warn、urgent）的点标红，留意的标橙。
 */
export function Chart({ kind, points, start, end }: { kind: Kind; points: Point[]; start: string; end: string }) {
  const t0 = new Date(`${start}T00:00:00+08:00`).getTime();
  const t1 = new Date(`${end}T00:00:00+08:00`).getTime() + DAY;
  const refs = REFS[kind];
  const vals = [...points.map((p) => p.value), ...points.flatMap((p) => (p.value2 == null ? [] : [p.value2]))];
  const refVals = refs.map((r) => r.v);
  let lo = Math.min(...vals, ...refVals);
  let hi = Math.max(...vals, ...refVals);
  if (kind === 'weight') {
    lo -= 2;
    hi += 2;
  }
  const ticks = niceTicks(lo, hi);
  lo = ticks[0];
  hi = ticks[ticks.length - 1];
  const x = (iso: string) => L + ((new Date(iso).getTime() - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const days = Math.round((t1 - t0) / DAY);
  const every = days <= 7 ? 1 : 5;
  const labels = [];
  for (let i = 0; i < days; i += every) {
    const d = new Date(t0 + i * DAY + 8 * 3600_000);
    labels.push({ x: L + ((i + 0.5) / days) * (W - L - R), text: `${d.getUTCMonth() + 1}/${d.getUTCDate()}` });
  }
  const line = (get: (p: Point) => number | null) =>
    points
      .filter((p) => get(p) != null)
      .map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(get(p) as number).toFixed(1)}`)
      .join(' ');
  const dot = (p: Point, v: number, key: string) => (
    <circle key={key} cx={x(p.at)} cy={y(v)} r={p.level === 'normal' ? 2.6 : 3.6} className={`cr-dot ${p.level}`} />
  );

  return (
    <svg className="cr-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="趋势图">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="cr-grid-line" />
          <text x={L - 6} y={y(t) + 4} className="cr-axis" textAnchor="end">
            {t}
          </text>
        </g>
      ))}
      {refs.map((r) => (
        <line key={r.label} x1={L} x2={W - R} y1={y(r.v)} y2={y(r.v)} className="cr-ref" />
      ))}
      {labels.map((l) => (
        <text key={l.text} x={l.x} y={H - 8} className="cr-axis" textAnchor="middle">
          {l.text}
        </text>
      ))}
      <path d={line((p) => p.value)} className="cr-line main" />
      {kind === 'bp' && <path d={line((p) => p.value2)} className="cr-line second" />}
      {points.map((p, i) => dot(p, p.value, `a${i}`))}
      {kind === 'bp' && points.map((p, i) => (p.value2 == null ? null : dot(p, p.value2, `b${i}`)))}
    </svg>
  );
}
