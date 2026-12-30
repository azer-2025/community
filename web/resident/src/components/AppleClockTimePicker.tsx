import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppleChipGroup } from './AppleChipGroup';
import './apple-clock-picker.css';

const ROW_H = 32;

function parseMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{1,2})/.exec((hhmm || '').trim());
  if (!m) return 18 * 60;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const mi = Math.min(59, Math.max(0, Number(m[2])));
  return h * 60 + mi;
}

function formatMinutes(total: number): string {
  const wrapped = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function nearestStep(total: number, step: number): number {
  return (Math.round(total / step) * step) % 1440;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** 连续阻尼弹簧角度（60fps RAF，支持中途打断平滑重定位，绝不 360° 倒转） */
function useSpringAngle(targetDeg: number): number {
  const [angle, setAngle] = useState(targetDeg);
  const stateRef = useRef({ cur: targetDeg, vel: 0, target: targetDeg });
  const rafRef = useRef(0);

  useEffect(() => {
    const s = stateRef.current;
    // 最短路径连续累加，避免 350° → 10° 倒转一圈
    const delta = ((((targetDeg - s.cur) % 360) + 540) % 360) - 180;
    s.target = s.cur + delta;

    if (prefersReducedMotion()) {
      s.cur = s.target;
      s.vel = 0;
      setAngle(s.cur);
      return;
    }

    cancelAnimationFrame(rafRef.current);
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const stiffness = 240;
      const damping = 22;
      const force = (s.target - s.cur) * stiffness;
      s.vel = (s.vel + force * dt) * Math.exp(-damping * dt);
      s.cur += s.vel * dt;
      if (Math.abs(s.target - s.cur) < 0.08 && Math.abs(s.vel) < 0.15) {
        s.cur = s.target;
        s.vel = 0;
        setAngle(s.cur);
        return;
      }
      setAngle(s.cur);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [targetDeg]);

  return angle;
}

function polarToCartesian(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function sectorPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const sweep = (((endDeg - startDeg) % 360) + 360) % 360;
  if (sweep < 1) return '';
  const p1 = polarToCartesian(cx, cy, r, startDeg);
  const p2 = polarToCartesian(cx, cy, r, startDeg + sweep);
  const large = sweep > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

function TimeWheel({
  slots,
  selectedMinutes,
  onSelect,
  ariaLabel,
}: {
  slots: number[];
  selectedMinutes: number;
  onSelect: (mins: number) => void;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const lastEmittedRef = useRef<number | null>(null);
  const activeIdx = useMemo(() => {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < slots.length; i += 1) {
      const d = Math.abs(slots[i] - selectedMinutes);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }, [slots, selectedMinutes]);

  // 仅在首次挂载或外部受控值变化时定位滚动条，绝不在用户拖拽期间反向拉扯
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (lastEmittedRef.current === selectedMinutes) {
      lastEmittedRef.current = null;
      return;
    }
    const targetTop = activeIdx * ROW_H;
    if (!mountedRef.current) {
      mountedRef.current = true;
      el.scrollTop = targetTop;
      return;
    }
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      el.scrollTo({ top: targetTop, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
    }
  }, [activeIdx, selectedMinutes]);

  // iOS Safari 触摸边界隔离：滑到顶/底或拖动滚轮时彻底阻止事件冒泡和外层弹窗跟随滚动
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    let startY = 0;
    const onTouchStart = (e: TouchEvent) => {
      startY = e.touches[0]?.clientY ?? 0;
      e.stopPropagation();
    };
    const onTouchMove = (e: TouchEvent) => {
      const curY = e.touches[0]?.clientY ?? startY;
      const dy = curY - startY;
      const atTop = el.scrollTop <= 0 && dy > 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && dy < 0;
      e.stopPropagation();
      if (atTop || atBottom) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(slots.length - 1, Math.round(el.scrollTop / ROW_H)));
    if (slots[idx] !== selectedMinutes) {
      lastEmittedRef.current = slots[idx];
      onSelect(slots[idx]);
    }
  }, [onSelect, selectedMinutes, slots]);

  return (
    <div className="ap-clk-wheel-wrap">
      <div className="ap-clk-wheel-band" aria-hidden="true" />
      <div ref={listRef} className="ap-clk-wheel" role="listbox" aria-label={ariaLabel} onScroll={handleScroll}>
        <div className="ap-clk-spacer" aria-hidden="true" />
        {slots.map((mins, i) => {
          const dist = Math.abs(i - activeIdx);
          const isOn = dist === 0;
          return (
            <button
              key={mins}
              type="button"
              role="option"
              aria-selected={isOn}
              className={`ap-clk-opt${isOn ? ' is-on' : dist === 1 ? ' is-near' : ' is-far'}`}
              onClick={() => {
                lastEmittedRef.current = null;
                onSelect(mins);
                listRef.current?.scrollTo({
                  top: i * ROW_H,
                  behavior: prefersReducedMotion() ? 'instant' : 'smooth',
                });
              }}
            >
              {formatMinutes(mins)}
            </button>
          );
        })}
        <div className="ap-clk-spacer" aria-hidden="true" />
      </div>
    </div>
  );
}

/**
 * 苹果液态玻璃模拟时钟指针时间选择器：
 * - 左侧：带 12 刻度与 60fps 阻尼弹簧指针的苹果磨砂表盘，时间段模式下绘制蓝色扇形弧面；
 * - 右侧：丝滑吸附滚轮（支持滑动吸附与点击跳转），居中加粗高亮，上下渐隐；
 * - 可选单点/时间段模式切换（接入 AppleChipGroup 2D 液态玻璃飞移滑块）。
 */
export function AppleClockTimePicker({
  value,
  onChange,
  allowRange = false,
  endValue,
  onEndChange,
  stepMinutes = 30,
  compact = false,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  allowRange?: boolean;
  endValue?: string;
  onEndChange?: (hhmm: string) => void;
  stepMinutes?: number;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<'single' | 'range'>(allowRange && endValue ? 'range' : 'single');
  const startMin = parseMinutes(value);
  const [localEnd, setLocalEnd] = useState(() =>
    endValue ? parseMinutes(endValue) : (nearestStep(startMin, stepMinutes) + 90) % 1440,
  );
  const endMin = endValue ? parseMinutes(endValue) : localEnd;

  const slots = useMemo(() => {
    const arr: number[] = [];
    for (let m = 0; m < 1440; m += stepMinutes) arr.push(m);
    if (!arr.includes(startMin)) {
      arr.push(startMin);
      arr.sort((a, b) => a - b);
    }
    return arr;
  }, [stepMinutes, startMin]);

  const startHourTarget = ((startMin / 60) % 12) * 30;
  const startMinTarget = (startMin % 60) * 6;
  const endHourTarget = ((endMin / 60) % 12) * 30;

  const hourAngle = useSpringAngle(startHourTarget);
  const minAngle = useSpringAngle(startMinTarget);
  const endHourAngle = useSpringAngle(endHourTarget);

  const arcD = mode === 'range' ? sectorPath(58, 58, 43, hourAngle, endHourAngle) : '';

  const handleStart = (mins: number) => {
    onChange(formatMinutes(mins));
  };

  const handleEnd = (mins: number) => {
    setLocalEnd(mins);
    onEndChange?.(formatMinutes(mins));
  };

  return (
    <div className={`ap-clk${compact ? ' is-compact' : ''}`} data-no-drawer>
      {allowRange && (
        <div className="ap-clk-mode">
          <AppleChipGroup
            ariaLabel="时间模式"
            variant="chips"
            layout="wrap"
            options={[
              { value: 'single', label: '单点时间' },
              { value: 'range', label: '时间段' },
            ]}
            value={mode}
            onChange={(v) => setMode(v)}
          />
        </div>
      )}

      <div className={`ap-clk-body${mode === 'range' ? ' is-range' : ''}`}>
        <div className="ap-clk-dial-wrap" aria-hidden="true">
          <svg className="ap-clk-dial" viewBox="0 0 116 116">
            <circle cx="58" cy="58" r="55" className="ap-clk-face" />
            {Array.from({ length: 12 }, (_, i) => {
              const deg = i * 30;
              const major = i % 3 === 0;
              const p1 = polarToCartesian(58, 58, major ? 42 : 45, deg);
              const p2 = polarToCartesian(58, 58, 50, deg);
              return (
                <line
                  key={deg}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  className={major ? 'ap-clk-tick is-major' : 'ap-clk-tick'}
                />
              );
            })}
            {arcD && <path d={arcD} className="ap-clk-arc" />}
            {/* 时针 */}
            <g style={{ transform: `rotate(${hourAngle}deg)`, transformOrigin: '58px 58px' }}>
              <line x1="58" y1="58" x2="58" y2="30" className="ap-clk-hand is-hour" />
            </g>
            {/* 分针（单点模式）或结束时针（时间段模式） */}
            {mode === 'single' ? (
              <g style={{ transform: `rotate(${minAngle}deg)`, transformOrigin: '58px 58px' }}>
                <line x1="58" y1="58" x2="58" y2="19" className="ap-clk-hand is-min" />
              </g>
            ) : (
              <g style={{ transform: `rotate(${endHourAngle}deg)`, transformOrigin: '58px 58px' }}>
                <line x1="58" y1="58" x2="58" y2="23" className="ap-clk-hand is-end" />
              </g>
            )}
            <circle cx="58" cy="58" r="3.4" className="ap-clk-pivot" />
          </svg>
        </div>

        <div className="ap-clk-wheels">
          <TimeWheel slots={slots} selectedMinutes={startMin} onSelect={handleStart} ariaLabel="开始时间" />
          {mode === 'range' && (
            <>
              <span className="ap-clk-dash" aria-hidden="true">
                –
              </span>
              <TimeWheel slots={slots} selectedMinutes={endMin} onSelect={handleEnd} ariaLabel="结束时间" />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
