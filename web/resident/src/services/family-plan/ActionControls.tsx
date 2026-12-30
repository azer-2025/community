import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Minus, Plus } from 'lucide-react';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppleChipGroup, Button } from '../../components';
import { AppleClockTimePicker } from '../../components/AppleClockTimePicker';
import { type Context, inputTime, memberName } from './action-api';
import './action-controls.css';

export type DateField = {
  label: string;
  value: string;
  max?: string;
  select: (value: string) => void;
  trigger: HTMLButtonElement;
};
const days = ['一', '二', '三', '四', '五', '六', '日'];
const movement: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const enc = (d: Date) => d.toISOString().slice(0, 10);
const utc = (key: string) => new Date(`${key}T00:00:00Z`);
const pct = (n: number) => String(n).padStart(2, '0');
const prettyDay = (value: string) => {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return [y, '年', m, '月', d, '日'].join('');
};
const getMin = () => inputTime(new Date(Date.now() + 60_000).toISOString());
const absoluteMax = '2100-12-31T23:59';
function addDays(value: string, delta: number) {
  const date = utc(value);
  date.setUTCDate(date.getUTCDate() + delta);
  return enc(date);
}
function addMonths(value: string, delta: number) {
  const date = utc(value);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + delta;
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return enc(new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), count))));
}
function clampDate(value: string, first: string, last: string) {
  return value < first ? first : value > last ? last : value;
}
const validUnit = (text: string, max: number) => /^\d{1,2}$/u.test(text) && Number(text) <= max;

export function DateFieldButton({
  label,
  displayLabel,
  value,
  max,
  select,
  onOpen,
  disabled,
  expanded,
}: Omit<DateField, 'trigger'> & {
  onOpen: (request: DateField) => void;
  disabled?: boolean;
  expanded?: boolean;
  displayLabel?: string;
}) {
  const dateValue = value ? [prettyDay(value), ' ', value.slice(11, 16)].join('') : '请选择日期和时间';
  return (
    <div className="fa-field">
      <span className="fa-field-label">{displayLabel ?? label}</span>
      <button
        className="fa-field-trigger"
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={expanded || undefined}
        disabled={disabled}
        onClick={(event) => onOpen({ label, value, max, select, trigger: event.currentTarget })}
      >
        <CalendarDays size={17} aria-hidden />
        <span>{dateValue}</span>
        <ChevronRight size={15} aria-hidden />
      </button>
    </div>
  );
}

export function DateTimeEditor({ field, onBack }: { field: DateField; onBack: () => void }) {
  const [min] = useState(getMin);
  const max = field.max || absoluteMax;
  const firstDay = min.slice(0, 10);
  const lastDay = max.slice(0, 10);
  const [initial] = useState(() => {
    if (field.value && field.value >= min && field.value <= max) return field.value;
    if (min >= max) return min;
    const preferred = `${firstDay}T18:00`;
    return preferred >= min && preferred <= max ? preferred : min;
  });
  const [day, setDay] = useState(initial.slice(0, 10));
  const [cursor, setCursor] = useState(day);
  const [hours, setHours] = useState(initial.slice(11, 13));
  const [minutes, setMinutes] = useState(initial.slice(14, 16));
  const selected = `${day}T${pct(Number(hours))}:${pct(Number(minutes))}`;
  const within = min <= max && selected >= min && selected <= max;
  const selectedValid = validUnit(hours, 23) && validUnit(minutes, 59) && within;
  const calendarRef = useRef<HTMLButtonElement>(null);
  const focusAfterChange = useRef(false);
  useEffect(() => {
    if (focusAfterChange.current && calendarRef.current?.dataset.date === cursor) {
      focusAfterChange.current = false;
      calendarRef.current.focus({ preventScroll: true });
    }
  }, [cursor]);
  const changeCursor = (value: string, focus: boolean) => {
    if (firstDay > lastDay) return;
    const next = clampDate(value, firstDay, lastDay);
    if (next === cursor && focus) {
      calendarRef.current?.focus({ preventScroll: true });
      return;
    }
    focusAfterChange.current = focus;
    setCursor(next);
  };
  const keyNav = (event: KeyboardEvent<HTMLButtonElement>) => {
    const add = movement[event.key];
    if (add !== undefined) {
      event.preventDefault();
      changeCursor(addDays(cursor, add), true);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      changeCursor(addMonths(cursor, event.key === 'PageUp' ? -1 : 1), true);
    }
  };
  const gridRef = useRef<HTMLElement>(null);
  const btnMap = useRef(new Map<string, HTMLButtonElement>());
  const [thumb, setThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const thumbReady = useRef(false);
  const [thumbAnim, setThumbAnim] = useState(false);
  const source = utc(cursor);
  const year = source.getUTCFullYear();
  const month = source.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1));
  const offset = (start.getUTCDay() + 6) % 7;
  const previous = addMonths(cursor, -1);
  const next = addMonths(cursor, 1);
  const cells = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(year, month, i - offset + 1)));

  const monthKey = `${year}-${month}`;

  useLayoutEffect(() => {
    const measure = () => {
      const btn = monthKey ? btnMap.current.get(day) : undefined;
      if (!btn) {
        setThumb(null);
        return;
      }
      setThumb({ x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight });
      if (!thumbReady.current) {
        thumbReady.current = true;
        requestAnimationFrame(() => setThumbAnim(true));
      }
    };
    measure();
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [day, monthKey]);

  return (
    <div className="fa-dt-editor">
      <div className="fa-dt-nav">
        <button
          type="button"
          aria-label="上个月"
          disabled={previous.slice(0, 7) < firstDay.slice(0, 7)}
          onClick={() => changeCursor(previous, false)}
        >
          <ChevronLeft size={20} aria-hidden />
        </button>
        <strong aria-live="polite">
          {year} 年 {month + 1} 月
        </strong>
        <button
          type="button"
          aria-label="下个月"
          disabled={next.slice(0, 7) > lastDay.slice(0, 7)}
          onClick={() => changeCursor(next, false)}
        >
          <ChevronRight size={20} aria-hidden />
        </button>
      </div>
      <div className="fa-dt-week" aria-hidden>
        {days.map((text) => (
          <span key={text}>{text}</span>
        ))}
      </div>
      <section ref={gridRef} className="fa-dt-grid" aria-label="日历日期">
        {thumb && (
          <span
            className={`ap-chip-thumb fa-dt-thumb${thumbAnim ? ' is-anim' : ''}`}
            aria-hidden="true"
            style={{
              width: thumb.w,
              height: thumb.h,
              transform: `translate3d(${thumb.x}px, ${thumb.y}px, 0)`,
            }}
          />
        )}
        {cells.map((cell) => {
          const key = enc(cell);
          return (
            <button
              key={key}
              type="button"
              data-date={key}
              ref={(node) => {
                if (node) btnMap.current.set(key, node);
                else btnMap.current.delete(key);
                if (key === cursor) calendarRef.current = node;
              }}
              aria-label={prettyDay(key)}
              aria-pressed={key === day}
              aria-current={key === firstDay ? 'date' : undefined}
              data-other={cell.getUTCMonth() !== month || undefined}
              disabled={key < firstDay || key > lastDay}
              tabIndex={key === cursor ? 0 : -1}
              onKeyDown={keyNav}
              onClick={() => {
                setDay(key);
                changeCursor(key, false);
              }}
            >
              {cell.getUTCDate()}
            </button>
          );
        })}
      </section>
      <div className="fa-dt-time-label">
        <Clock3 size={17} aria-hidden />
        <strong>时间</strong>
        <span>北京时间 · 24 小时制</span>
      </div>
      <AppleClockTimePicker
        value={`${pct(Number(hours))}:${pct(Number(minutes))}`}
        onChange={(hhmm) => {
          const [h, m] = hhmm.split(':');
          if (h !== undefined) setHours(h);
          if (m !== undefined) setMinutes(m);
        }}
        allowRange
        stepMinutes={30}
      />
      <p className={`fa-hint fa-dt-hint${selectedValid ? ' is-hidden' : ''}`} role="status" aria-hidden={selectedValid}>
        {!within ? '请选择未来的时间，任务截止不能晚于聚餐。' : '小时填 0–23，分钟填 0–59。'}
      </p>
      <div className="fa-inline fa-shortcuts fa-dt-submit">
        <Button kind="ghost" onClick={onBack}>
          取消选时间
        </Button>
        <Button
          disabled={!selectedValid}
          onClick={() => {
            field.select(selected);
            onBack();
          }}
        >
          确认时间
        </Button>
      </div>
    </div>
  );
}
function Unit({
  label,
  value,
  maximum,
  change,
}: {
  label: string;
  value: string;
  maximum: number;
  change: (text: string) => void;
}) {
  const n = Number(value) || 0;
  return (
    <div className="fa-stepper">
      <button
        type="button"
        aria-label={`减少${label}`}
        disabled={n <= 0}
        onClick={() => change(pct(Math.max(0, n - 1)))}
      >
        <Minus size={15} aria-hidden />
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        type="text"
        maxLength={2}
        value={value}
        onChange={(e) => change(e.target.value.replace(/[^0-9]/gu, '').slice(0, 2))}
      />
      <button
        type="button"
        aria-label={`增加${label}`}
        disabled={n >= maximum}
        onClick={() => change(pct(Math.min(maximum, n + 1)))}
      >
        <Plus size={15} aria-hidden />
      </button>
    </div>
  );
}
export function PeopleField({ value, change }: { value: number; change: (count: number) => void }) {
  return (
    <div className="fa-field">
      <span className="fa-field-label">人数</span>
      <div className="fa-stepper">
        <button
          type="button"
          aria-label="减少人数"
          disabled={value <= 1}
          onClick={() => change(Math.min(30, value - 1))}
        >
          <Minus size={16} aria-hidden />
        </button>
        <input
          aria-label="人数"
          inputMode="numeric"
          type="text"
          maxLength={2}
          value={value || ''}
          onChange={(e) => change(Number(e.target.value.replace(/[^0-9]/gu, '').slice(0, 2)))}
        />
        <button type="button" aria-label="增加人数" disabled={value >= 30} onClick={() => change(value + 1)}>
          <Plus size={16} aria-hidden />
        </button>
      </div>
      {(value < 1 || value > 30) && (
        <small className="fa-hint" role="status">
          填写 1–30 人
        </small>
      )}
    </div>
  );
}
export function MemberField({
  label,
  value,
  change,
  data,
}: {
  label: string;
  value: number;
  change: (id: number) => void;
  data: Context;
}) {
  return (
    <fieldset className="fa-members">
      <legend>{label}</legend>
      <AppleChipGroup
        ariaLabel={label}
        variant="chips"
        layout="wrap"
        options={data.members.map((member) => ({
          value: String(member.id),
          label: memberName(data, member.id),
        }))}
        value={String(value)}
        onChange={(next) => change(Number(next))}
      />
    </fieldset>
  );
}
