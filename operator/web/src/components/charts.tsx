import { useId, useRef, useState } from 'react';

interface Series {
  key: string;
  label: string;
  dash?: boolean;
  /** 右轴（比例类，0～1） */
  right?: boolean;
}

/** 坐标轴上限：取比最大值稍大的整齐数（1、1.2、1.5、2、2.5、3、4、5、6、8、10 × 10 的幂） */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => f <= x) ?? 10;
  return step * p;
}

/** 折线（主轴是数量，可选一条右轴比例线）。悬停显示数值。 */
export function LineChart<T extends Record<string, number | string>>({
  data,
  x,
  series,
  height = 240,
  area = true,
  fmtRight = (v: number) => `${(v * 100).toFixed(0)}%`,
}: {
  data: T[];
  x: keyof T;
  series: Series[];
  height?: number;
  area?: boolean;
  fmtRight?: (v: number) => string;
}) {
  const id = useId().replace(/:/g, '');
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = height;
  const pad = { l: series.some((s) => !s.right) ? 40 : 12, r: series.some((s) => s.right) ? 44 : 12, t: 12, b: 26 };
  const left = series.filter((s) => !s.right);
  const right = series.filter((s) => s.right);
  const maxL = niceMax(Math.max(1, ...data.flatMap((d) => left.map((s) => Number(d[s.key])))));
  const maxR = right.length ? niceMax(Math.max(0.01, ...data.flatMap((d) => right.map((s) => Number(d[s.key]))))) : 1;
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const px = (i: number) => pad.l + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const py = (v: number, r?: boolean) => pad.t + ih - (v / (r ? maxR : maxL)) * ih;
  const path = (s: Series) => data.map((d, i) => `${i ? 'L' : 'M'}${px(i)},${py(Number(d[s.key]), s.right)}`).join('');
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  // 刻度从最后一天往前按间隔取：今天一定显示，间距也一致（不会出现最后两个挤在一起）
  const every = Math.max(1, Math.ceil(data.length / 8));

  const onMove = (e: React.MouseEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !data.length) return;
    const xr = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((xr - pad.l) / iw) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 悬停只用来显示数值提示，同样的数据在表格里有
    <div ref={box} style={{ position: 'relative' }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} role="img">
        <defs>
          <linearGradient id={`af${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--primary)' }} stopOpacity="0.16" />
            <stop offset="1" style={{ stopColor: 'var(--primary)' }} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={pad.l} x2={W - pad.r} y1={pad.t + ih * (1 - t)} y2={pad.t + ih * (1 - t)} />
            {left.length > 0 && (
              <text className="axis" x={pad.l - 8} y={pad.t + ih * (1 - t) + 4} textAnchor="end">
                {Math.round(maxL * t)}
              </text>
            )}
            {right.length > 0 && (
              <text className="axis" x={W - pad.r + 8} y={pad.t + ih * (1 - t) + 4}>
                {fmtRight(maxR * t)}
              </text>
            )}
          </g>
        ))}
        {data.map((d, i) =>
          (data.length - 1 - i) % every === 0 ? (
            <text key={String(d[x])} className="axis" x={px(i)} y={H - 6} textAnchor="middle">
              {String(d[x])}
            </text>
          ) : null,
        )}
        {area && left[0] && data.length > 1 && (
          <path
            d={`${path(left[0])}L${px(data.length - 1)},${pad.t + ih}L${px(0)},${pad.t + ih}Z`}
            fill={`url(#af${id})`}
          />
        )}
        {series.map((s) => (
          <path key={s.key} className={`line${s.dash ? ' dash' : ''}`} d={path(s)} vectorEffect="non-scaling-stroke" />
        ))}
        {hover !== null && (
          <>
            <line
              className="hover-line"
              x1={px(hover)}
              x2={px(hover)}
              y1={pad.t}
              y2={pad.t + ih}
              vectorEffect="non-scaling-stroke"
            />
            {series.map((s) => (
              <circle
                key={s.key}
                cx={px(hover)}
                cy={py(Number(data[hover][s.key]), s.right)}
                r={3.5}
                fill="#fff"
                style={{ stroke: 'var(--primary)' }}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </>
        )}
      </svg>
      {hover !== null && (
        <div
          className="chart-tip"
          style={{
            left: `${(px(hover) / W) * 100}%`,
            top: `${(Math.min(...series.map((s) => py(Number(data[hover][s.key]), s.right))) / H) * 100}%`,
          }}
        >
          <div style={{ opacity: 0.7 }}>{String(data[hover][x])}</div>
          {series.map((s) => (
            <div key={s.key}>
              {s.label}{' '}
              <b>{s.right ? fmtRight(Number(data[hover][s.key])) : Number(data[hover][s.key]).toLocaleString()}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 竖向柱状图 */
export function BarChart<T extends Record<string, number | string>>({
  data,
  x,
  y,
  label,
  height = 220,
  highlightLast,
}: {
  data: T[];
  x: keyof T;
  y: keyof T;
  label: string;
  height?: number;
  highlightLast?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = height;
  const pad = { l: 36, r: 8, t: 12, b: 26 };
  const max = niceMax(Math.max(1, ...data.map((d) => Number(d[y]))));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / Math.max(1, data.length);
  const bw = Math.min(28, slot * 0.56);
  // 同上：从最后一根往前取刻度
  const every = Math.max(1, Math.ceil(data.length / 10));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 悬停只用来显示数值提示
    <div style={{ position: 'relative' }} onMouseLeave={() => setHover(null)}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} role="img">
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line className="grid-line" x1={pad.l} x2={W - pad.r} y1={pad.t + ih * (1 - t)} y2={pad.t + ih * (1 - t)} />
            <text className="axis" x={pad.l - 8} y={pad.t + ih * (1 - t) + 4} textAnchor="end">
              {Math.round(max * t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const h = (Number(d[y]) / max) * ih;
          const cx = pad.l + slot * i + slot / 2;
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: 悬停只用来显示数值提示
            <g key={String(d[x])} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              <rect
                className={`bar${highlightLast && i !== data.length - 1 ? ' lite' : ''}`}
                x={cx - bw / 2}
                y={pad.t + ih - h}
                width={bw}
                height={Math.max(h, 1)}
                rx={4}
                opacity={hover === null || hover === i ? 1 : 0.45}
              />
              {(data.length - 1 - i) % every === 0 && (
                <text className="axis" x={cx} y={H - 6} textAnchor="middle">
                  {String(d[x])}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="chart-tip"
          style={{
            left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%`,
            top: `${((pad.t + ih - (Number(data[hover][y]) / max) * ih) / H) * 100}%`,
          }}
        >
          <div style={{ opacity: 0.7 }}>{String(data[hover][x])}</div>
          {label} <b>{Number(data[hover][y]).toLocaleString()}</b>
        </div>
      )}
    </div>
  );
}

/** 横向条形（占比） */
export function HBars({
  items,
  fmt = (v: number) => v.toLocaleString(),
}: {
  items: { name: string; value: number }[];
  fmt?: (v: number) => string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="hbars">
      {items.map((i) => (
        <div className="hbar" key={i.name}>
          <span className="ellipsis">{i.name}</span>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${(i.value / max) * 100}%` }} />
          </div>
          <b>{fmt(i.value)}</b>
        </div>
      ))}
    </div>
  );
}
