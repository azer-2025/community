import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { IosSheet } from '../../../components';
import { todayCn, weekday } from '../api';
import type { MenuDay, Period } from '../planner';
import PlanDatePicker from './PlanDatePicker';
import '../plan-date-compact.css';

const first = '1900-01-01';
const last = '9998-12-31';
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const shifts: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const utc = (value: string) => new Date(`${value}T00:00:00Z`);
const bounded = (value: string) => value >= first && value <= last;
const formatDay = (value: string) => {
  const [y, m, d] = value.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
function adjacentDay(value: string, step: number) {
  const date = utc(value);
  date.setUTCDate(date.getUTCDate() + step);
  return dateKey(date);
}
function moveMonth(value: string, delta: number) {
  const date = utc(value);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + delta;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return dateKey(new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), days))));
}

export default function RecipeCalendar({
  value,
  period,
  weekDays,
  onChange,
}: {
  value: string;
  period: Period;
  weekDays?: MenuDay[];
  onChange: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value);
  const [monthPicker, setMonthPicker] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const activeDay = useRef<HTMLButtonElement>(null);
  const shouldFocusDay = useRef(false);
  const today = todayCn();
  const startDate = weekDays?.[0]?.date ?? value;
  const step = (direction: number) =>
    period === 'month' ? moveMonth(value, direction) : adjacentDay(startDate, direction * (period === 'week' ? 7 : 1));
  const unit = { day: '天', week: '周', month: '月' }[period];
  const label =
    period === 'month' ? `${value.slice(0, 4)}年${Number(value.slice(5, 7))}月` : value.replaceAll('-', '.');
  const year = utc(cursor).getUTCFullYear();
  const month = utc(cursor).getUTCMonth();
  useEffect(() => {
    if (open && !monthPicker && shouldFocusDay.current && activeDay.current?.dataset.day === cursor) {
      shouldFocusDay.current = false;
      activeDay.current?.focus({ preventScroll: true });
    }
  }, [cursor, monthPicker, open]);

  const start = () => {
    shouldFocusDay.current = true;
    setCursor(value);
    setMonthPicker(period === 'month');
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  const choose = (date: string) => {
    if (!bounded(date)) return;
    onChange(date);
    close();
  };
  const change = (date: string, focus = false) => {
    if (!bounded(date)) return;
    if (focus && date === cursor) {
      activeDay.current?.focus({ preventScroll: true });
      return;
    }
    shouldFocusDay.current = focus;
    setCursor(date);
  };
  const moveDay = (event: KeyboardEvent<HTMLButtonElement>) => {
    const add = shifts[event.key];
    if (add !== undefined) {
      event.preventDefault();
      const day = utc(cursor);
      day.setUTCDate(day.getUTCDate() + add);
      change(dateKey(day), true);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      change(moveMonth(cursor, event.key === 'PageUp' ? -1 : 1), true);
    }
  };
  const firstDay = new Date(Date.UTC(year, month, 1));
  const offset = (firstDay.getUTCDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(year, month, i - offset + 1)));
  const previous = moveMonth(cursor, monthPicker ? -12 : -1);
  const next = moveMonth(cursor, monthPicker ? 12 : 1);
  return (
    <>
      <div className={{ day: 'rc-date-stepper', week: 'rc-week-heading', month: 'rc-month-heading' }[period]}>
        {period === 'month' && (
          <>
            <button
              ref={trigger}
              type="button"
              className="rc-pick-month"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={start}
            >
              {label}
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => onChange(today)}>
              今天
            </button>
          </>
        )}
        <button
          type="button"
          aria-label={`上一${unit}`}
          disabled={!bounded(step(-1))}
          onClick={() => onChange(step(-1))}
        >
          <ChevronLeft size={19} />
        </button>
        {period === 'week' ? (
          <h2>
            <button type="button" ref={trigger} aria-haspopup="dialog" aria-expanded={open} onClick={start}>
              七天菜谱
            </button>
          </h2>
        ) : (
          period === 'day' && (
            <button
              ref={trigger}
              type="button"
              className="rc-calendar-launch"
              aria-label={`选择计划日期，${formatDay(value)}`}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={start}
            >
              <CalendarDays size={18} aria-hidden="true" />
              <time dateTime={value}>{label}</time>
              <span>{value === today ? '今天' : weekday(value).w}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )
        )}
        <button type="button" aria-label={`下一${unit}`} disabled={!bounded(step(1))} onClick={() => onChange(step(1))}>
          <ChevronRight size={19} />
        </button>
      </div>
      {open && (
        <IosSheet
          className="rc-recipe-sheet rc-date-sheet"
          title={period === 'month' ? '选择月份' : '选择计划日期'}
          onClose={close}
        >
          {weekDays && weekDays.length > 0 && !monthPicker && (
            <PlanDatePicker days={weekDays} date={value} onChange={choose} />
          )}
          <div className="rc-date-nav">
            <button
              type="button"
              aria-label={monthPicker ? '上一年' : '上个月'}
              disabled={!bounded(previous)}
              onClick={() => change(previous)}
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              className="rc-date-month"
              aria-expanded={monthPicker}
              disabled={period === 'month'}
              onClick={() => setMonthPicker((now) => !now)}
            >
              {year} 年{!monthPicker && ` ${month + 1} 月`} {period !== 'month' && <ChevronDown size={15} />}
            </button>
            <button
              type="button"
              aria-label={monthPicker ? '下一年' : '下个月'}
              disabled={!bounded(next)}
              onClick={() => change(next)}
            >
              <ChevronRight size={20} />
            </button>
          </div>
          {monthPicker ? (
            <div className="rc-month-grid">
              {months.map((number) => (
                <button
                  key={number}
                  type="button"
                  aria-pressed={number === month + 1}
                  onClick={() => {
                    if (period === 'month') {
                      choose(
                        moveMonth(
                          value,
                          (year - utc(value).getUTCFullYear()) * 12 + number - 1 - utc(value).getUTCMonth(),
                        ),
                      );
                      return;
                    }
                    shouldFocusDay.current = true;
                    setCursor(dateKey(new Date(Date.UTC(year, number - 1, 1))));
                    setMonthPicker(false);
                  }}
                >
                  {number} 月
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="rc-date-week" aria-hidden="true">
                {weekdays.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <section className="rc-date-grid" aria-label="日历日期">
                {cells.map((cell) => {
                  const key = dateKey(cell);
                  const otherMonth = cell.getUTCMonth() !== month;
                  return (
                    <button
                      key={key}
                      type="button"
                      ref={key === cursor ? activeDay : null}
                      data-day={key}
                      tabIndex={key === cursor ? 0 : -1}
                      disabled={!bounded(key)}
                      aria-label={formatDay(key)}
                      aria-pressed={key === value}
                      aria-current={key === today ? 'date' : undefined}
                      className={otherMonth ? 'other-month' : ''}
                      onClick={() => choose(key)}
                      onKeyDown={moveDay}
                    >
                      {cell.getUTCDate()}
                    </button>
                  );
                })}
              </section>
            </>
          )}
          <div className="rc-date-footer">
            <button type="button" onClick={() => choose(today)}>
              今天
            </button>
          </div>
        </IosSheet>
      )}
    </>
  );
}
