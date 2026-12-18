import { CalendarDays } from 'lucide-react';
import { type KeyboardEvent, useRef } from 'react';
import { todayCn, weekday } from '../api';
import type { MenuDay } from '../planner';

const shift: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

export default function PlanDatePicker({
  days,
  date,
  onChange,
}: {
  days: MenuDay[];
  date: string;
  onChange: (value: string) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const today = todayCn();
  const first = days[0].date;
  const last = days[days.length - 1].date;
  const onKeys = (event: KeyboardEvent<HTMLButtonElement>, current: number) => {
    const delta = shift[event.key];
    const lastIndex = days.length - 1;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? lastIndex
          : delta !== undefined
            ? Math.min(lastIndex, Math.max(0, current + delta))
            : undefined;
    if (next === undefined) return;
    event.preventDefault();
    if (next === current) return;
    const selected = days[next].date;
    onChange(selected);
    panel.current?.querySelector<HTMLButtonElement>(`button[data-date="${selected}"]`)?.focus({ preventScroll: true });
  };
  return (
    <section className="rc-plan-days is-week" ref={panel} aria-label="七天选日">
      <div className="rc-plan-days-head">
        <h3>
          <CalendarDays size={18} aria-hidden="true" />
          七天安排
        </h3>
        <span>
          {Number(first.slice(5, 7))}月{Number(first.slice(-2))}日 –{' '}
          {first.slice(0, 7) !== last.slice(0, 7) && `${Number(last.slice(5, 7))}月`}
          {Number(last.slice(-2))}日
        </span>
      </div>
      <div className="rc-plan-day-grid">
        <span
          aria-hidden="true"
          className="rc-week-highlight"
          style={{ transform: `translateX(${days.findIndex((day) => day.date === date) * 100}%)` }}
        />
        {days.map((d, i) => {
          const { w } = weekday(d.date);
          const selected = d.date === date;
          return (
            <button
              key={d.date}
              type="button"
              data-date={d.date}
              aria-pressed={selected}
              aria-label={`${d.date} ${w}`}
              aria-current={d.date === today ? 'date' : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(d.date)}
              onKeyDown={(event) => onKeys(event, i)}
            >
              <span className="rc-plan-day-name">{d.date === today ? '今天' : w}</span>
              <span className="rc-plan-day-digit">{Number(d.date.slice(-2))}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
