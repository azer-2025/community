import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ROW_H = 38;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function WheelColumn<T extends number>({
  items,
  value,
  format,
  onSelect,
  ariaLabel,
}: {
  items: readonly T[];
  value: T;
  format: (v: T) => string;
  onSelect: (v: T) => void;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const lastEmittedRef = useRef<T | null>(null);
  const activeIdx = Math.max(0, items.indexOf(value));

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (lastEmittedRef.current === value) {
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
  }, [activeIdx, value]);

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
      if (atTop || atBottom) e.preventDefault();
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
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ROW_H)));
    if (items[idx] !== value) {
      lastEmittedRef.current = items[idx];
      onSelect(items[idx]);
    }
  }, [items, onSelect, value]);

  return (
    <div className="sb-wheel-col">
      <div ref={listRef} className="sb-wheel-scroll" role="listbox" aria-label={ariaLabel} onScroll={handleScroll}>
        <div className="sb-wheel-pad" aria-hidden="true" />
        {items.map((item, i) => {
          const dist = Math.abs(i - activeIdx);
          const isOn = dist === 0;
          return (
            <button
              key={item}
              type="button"
              role="option"
              aria-selected={isOn}
              className={`sb-wheel-opt${isOn ? ' is-on' : dist === 1 ? ' is-near' : ''}`}
              onClick={() => {
                lastEmittedRef.current = null;
                onSelect(item);
                listRef.current?.scrollTo({
                  top: i * ROW_H,
                  behavior: prefersReducedMotion() ? 'instant' : 'smooth',
                });
              }}
            >
              {format(item)}
            </button>
          );
        })}
        <div className="sb-wheel-pad" aria-hidden="true" />
      </div>
    </div>
  );
}

/** 苹果双列惯性滚轮年月选择器（支持直接拨动年份与月份，一键回到本月） */
export function MonthWheelPicker({
  month,
  maxMonth,
  onConfirm,
}: {
  month: string;
  maxMonth: string;
  onConfirm: (nextMonth: string) => void;
}) {
  const [maxY, maxM] = maxMonth.split('-').map(Number);
  const [initY, initM] = month.split('-').map(Number);
  const [year, setYear] = useState(initY || maxY);
  const [mon, setMon] = useState(initM || maxM);

  const years = useMemo(() => {
    const start = Math.min(2020, initY || maxY);
    const arr: number[] = [];
    for (let y = start; y <= maxY; y += 1) arr.push(y);
    return arr;
  }, [initY, maxY]);

  const months = useMemo(() => {
    const limit = year >= maxY ? maxM : 12;
    return Array.from({ length: limit }, (_, i) => i + 1);
  }, [year, maxY, maxM]);

  const safeMon = year >= maxY && mon > maxM ? maxM : mon;
  const formatted = `${year}-${String(safeMon).padStart(2, '0')}`;

  return (
    <div className="sb-mpick" data-no-drawer>
      <div className="sb-mpick-stage">
        <div className="sb-mpick-band" aria-hidden="true" />
        <WheelColumn
          items={years}
          value={year}
          format={(y) => `${y}年`}
          onSelect={(y) => {
            setYear(y);
            if (y >= maxY && mon > maxM) setMon(maxM);
          }}
          ariaLabel="选择年份"
        />
        <WheelColumn items={months} value={safeMon} format={(m) => `${m}月`} onSelect={setMon} ariaLabel="选择月份" />
      </div>

      <div className="sb-mpick-foot">
        <button type="button" className="sb-mpick-btn is-ghost" onClick={() => onConfirm(maxMonth)}>
          回到本月
        </button>
        <button type="button" className="sb-mpick-btn is-primary" onClick={() => onConfirm(formatted)}>
          查看 {year}年{safeMon}月
        </button>
      </div>
    </div>
  );
}
