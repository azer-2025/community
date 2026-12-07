import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import './date-field.css';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  value: index,
  label: `${index + 1}月`,
}));
const pad = (value: number) => String(value).padStart(2, '0');

function parseDay(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
}

function dayValue(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function displayDay(value: string) {
  const date = parseDay(value);
  return date
    ? `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 周${WEEKDAYS[(date.getDay() + 6) % 7]}`
    : '';
}

export function DateField({
  value,
  onChange,
  ariaLabel,
  min,
  max,
  yearStart,
  yearEnd,
  placeholder = '选择日期',
  clearable = false,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  min?: string;
  max?: string;
  yearStart?: number;
  yearEnd?: number;
  placeholder?: string;
  clearable?: boolean;
}) {
  const initial = parseDay(value) ?? new Date();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(new Date(initial.getFullYear(), initial.getMonth(), 1));
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  useEffect(() => {
    const selected = parseDay(value);
    if (selected) setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
  }, [value]);

  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const leading = (first.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [
      ...Array.from({ length: leading }, () => null),
      ...Array.from({ length: count }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1)),
    ];
  }, [month]);

  const today = dayValue(new Date());
  const firstYear = yearStart ?? month.getFullYear() - 10;
  const lastYear = yearEnd ?? month.getFullYear() + 10;
  const years = Array.from({ length: Math.max(1, lastYear - firstYear + 1) }, (_, index) => firstYear + index);
  const choose = (date: Date) => {
    const next = dayValue(date);
    if ((min && next < min) || (max && next > max)) return;
    onChange(next);
    setOpen(false);
  };

  return (
    <div className="date-field" ref={root}>
      <button
        type="button"
        className={`date-field-trigger${open ? ' open' : ''}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        <CalendarDays size={18} />
        <span className={value ? '' : 'placeholder'}>{displayDay(value) || placeholder}</span>
        <ChevronDown size={17} />
      </button>
      {open && (
        <div className="date-popover" role="dialog" aria-label={`${ariaLabel}日历`}>
          <header>
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
            >
              <ChevronLeft size={19} />
            </button>
            <span className="date-selects">
              <select
                aria-label="年份"
                value={month.getFullYear()}
                onChange={(event) => setMonth(new Date(Number(event.target.value), month.getMonth(), 1))}
              >
                {years.map((year) => (
                  <option key={year} value={year}>
                    {year}年
                  </option>
                ))}
              </select>
              <select
                aria-label="月份"
                value={month.getMonth()}
                onChange={(event) => setMonth(new Date(month.getFullYear(), Number(event.target.value), 1))}
              >
                {MONTHS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </span>
            <button
              type="button"
              aria-label="下个月"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
            >
              <ChevronRight size={19} />
            </button>
          </header>
          <div className="date-weekdays" aria-hidden>
            {WEEKDAYS.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="date-grid">
            {days.map((date, index) =>
              date ? (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定日历网格，空白日期没有稳定值
                  key={index}
                  type="button"
                  className={`${value === dayValue(date) ? 'selected ' : ''}${today === dayValue(date) ? 'today' : ''}`}
                  aria-label={displayDay(dayValue(date))}
                  aria-pressed={value === dayValue(date)}
                  disabled={(Boolean(min) && dayValue(date) < min!) || (Boolean(max) && dayValue(date) > max!)}
                  onClick={() => choose(date)}
                >
                  {date.getDate()}
                </button>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: 空白格与日历位置一一对应
                <span key={`blank-${index}`} />
              ),
            )}
          </div>
          <footer>
            <button type="button" onClick={() => setOpen(false)}>
              取消
            </button>
            {clearable && value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                清除
              </button>
            )}
            <button
              type="button"
              disabled={Boolean((min && today < min) || (max && today > max))}
              onClick={() => choose(new Date())}
            >
              今天
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
