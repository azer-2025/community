import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { todayCn, weekday } from '../api';
import { totals } from '../cookbook';
import { allDishes, type MenuDay } from '../planner';
import RecipeCalendar from './RecipeCalendar';
import '../period-overview.css';

const weekLabels = ['一', '二', '三', '四', '五', '六', '日'];

export default function PeriodOverview({
  period,
  days,
  selected,
  onChange,
}: {
  period: 'week' | 'month';
  days: MenuDay[];
  selected: string;
  onChange: (date: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const gridId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const weekly = period === 'week';
  const today = todayCn();
  const amounts = days.map((day) => totals(allDishes(day)).kcal);
  const average = Math.round(amounts.reduce((sum, amount) => sum + amount, 0) / days.length);
  const peak = Math.max(...amounts, 1);
  const offset = (new Date(days[0].date).getUTCDay() + 6) % 7;
  return (
    <section className={`rc-range rc-range-${period}`} aria-label={weekly ? '七天菜谱' : '整月菜谱'}>
      {weekly ? (
        <div className="rc-range-title">
          <RecipeCalendar period="week" value={selected} weekDays={days} onChange={onChange} />
        </div>
      ) : (
        <RecipeCalendar period="month" value={selected} onChange={onChange} />
      )}
      <button
        type="button"
        ref={toggle}
        className="rc-range-toggle"
        aria-expanded={expanded}
        aria-controls={gridId}
        onClick={() => setExpanded(!expanded)}
      >
        <span>
          {weekday(selected).md} {weekday(selected).w} · 日均 {average.toLocaleString('zh-CN')} kcal
        </span>
        <span>
          {expanded ? '收起' : '展开'}
          {weekly ? '七天' : '日历'} <ChevronDown size={15} aria-hidden="true" />
        </span>
      </button>
      <div className="rc-range-grid" id={gridId} hidden={!expanded}>
        {!weekly && weekLabels.map((label) => <span key={label}>{label}</span>)}
        {days.map(({ date }, index) => (
          <button
            key={date}
            type="button"
            aria-label={`${date} ${weekday(date).w}，每人约 ${amounts[index]} kcal`}
            aria-pressed={date === selected}
            aria-current={date === today ? 'date' : undefined}
            style={!weekly && index === 0 ? { gridColumnStart: offset + 1 } : undefined}
            onClick={() => {
              onChange(date);
              setExpanded(false);
              toggle.current?.focus({ preventScroll: true });
            }}
          >
            {weekly && (
              <>
                <span>{weekday(date).w}</span>
                <span className="rc-range-bar" aria-hidden="true">
                  <i style={{ height: `${(amounts[index] / peak) * 100}%` }} />
                </span>
              </>
            )}
            <b>{Number(date.slice(-2))}</b>
            {weekly && <small>{amounts[index]}</small>}
          </button>
        ))}
      </div>
    </section>
  );
}
