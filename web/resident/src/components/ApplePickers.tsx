import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import './apple-pickers.css';

/** 将液态玻璃浮层挂载到 document.body，按视口/手机壳边界自动对齐并上下翻转，彻底避免被 overflow:hidden 或窄列裁剪 */
function PickerPortal({
  anchorRef,
  open,
  onClose,
  minWidth = 200,
  estimatedHeight = 260,
  className,
  role,
  ariaLabel,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  minWidth?: number;
  estimatedHeight?: number;
  className: string;
  role: 'listbox' | 'dialog';
  ariaLabel: string;
  children: ReactNode;
}) {
  const popRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties | null>(null);

  const reposition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const frame = anchor.closest<HTMLElement>('.dm-phone, .r-frame, .app-shell');
    const fb = frame ? frame.getBoundingClientRect() : null;
    const pad = 12;
    const minLeft = Math.max(pad, (fb?.left ?? 0) + pad);
    const maxRight = Math.min(window.innerWidth - pad, (fb?.right ?? window.innerWidth) - pad);
    const availW = Math.max(180, maxRight - minLeft);
    const width = Math.min(Math.max(rect.width, minWidth), availW);
    const left = Math.max(minLeft, Math.min(rect.left, maxRight - width));

    const vvH = window.visualViewport?.height ?? window.innerHeight;
    const minTop = Math.max(pad, (fb?.top ?? 0) + pad);
    const maxBottom = Math.min(vvH - pad, (fb?.bottom ?? vvH) - pad);
    const spaceBelow = maxBottom - rect.bottom - 6;
    const spaceAbove = rect.top - minTop - 6;
    const flipUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    if (role === 'dialog' && spaceBelow < estimatedHeight && spaceAbove < estimatedHeight) {
      const availH = Math.max(200, maxBottom - minTop);
      const targetH = Math.min(estimatedHeight, availH);
      const top = Math.max(minTop, Math.min(rect.bottom + 6, maxBottom - targetH));
      setStyle({
        position: 'fixed',
        left,
        width,
        top,
        bottom: 'auto',
        right: 'auto',
        maxHeight: availH,
        transformOrigin: 'center center',
      });
    } else if (flipUp) {
      setStyle({
        position: 'fixed',
        left,
        width,
        bottom: window.innerHeight - rect.top + 6,
        top: 'auto',
        right: 'auto',
        maxHeight: Math.max(160, Math.min(spaceAbove, 440)),
        transformOrigin: 'bottom center',
      });
    } else {
      setStyle({
        position: 'fixed',
        left,
        width,
        top: rect.bottom + 6,
        bottom: 'auto',
        right: 'auto',
        maxHeight: Math.max(160, Math.min(spaceBelow, 440)),
        transformOrigin: 'top center',
      });
    }
  }, [anchorRef, minWidth, estimatedHeight, role]);

  useLayoutEffect(() => {
    if (!open) {
      setStyle(null);
      return;
    }
    reposition();
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (popRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onMove = () => reposition();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, anchorRef, onClose, reposition]);

  if (!open || !style) return null;

  if (role === 'listbox') {
    return createPortal(
      <div
        ref={popRef}
        className={`${className} is-portal`}
        style={style}
        role="listbox"
        aria-label={ariaLabel}
        data-no-drawer
      >
        {children}
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={popRef}
      className={`${className} is-portal`}
      style={style}
      role="dialog"
      aria-label={ariaLabel}
      data-no-drawer
    >
      {children}
    </div>,
    document.body,
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/** 苹果液态玻璃下拉选择器：替代浏览器原生 <select> */
export function AppleSelect({
  value,
  options,
  onChange,
  placeholder = '请选择',
  ariaLabel,
  disabled,
}: {
  value: string;
  options: readonly SelectOption[];
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const current = options.find((o) => o.value === value);

  return (
    <div className="ap-pk-wrap" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className={`ap-pk-trigger${open ? ' is-open' : ''}${!current?.value ? ' is-placeholder' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ap-pk-val">{current?.label ?? placeholder}</span>
        <ChevronDown size={16} strokeWidth={2} className="ap-pk-chev" aria-hidden="true" />
      </button>

      <PickerPortal
        anchorRef={wrapRef}
        open={open}
        onClose={close}
        minWidth={180}
        estimatedHeight={Math.min(260, options.length * 44 + 16)}
        className="ap-pk-pop"
        role="listbox"
        ariaLabel={ariaLabel ?? placeholder}
      >
        {options.map((opt) => {
          const on = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={on}
              className={`ap-pk-opt${on ? ' is-on' : ''}`}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
            >
              <span>{opt.label}</span>
              {on && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
            </button>
          );
        })}
      </PickerPortal>
    </div>
  );
}

const WEEK_HEADS = ['一', '二', '三', '四', '五', '六', '日'] as const;

function parseIso(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function toIso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function todayIso(): string {
  const n = new Date();
  return toIso(n.getFullYear(), n.getMonth() + 1, n.getDate());
}

/** 苹果液态玻璃日期选择器：替代原生 <input type="date">，支持快捷切年份与月份 */
export function AppleDatePicker({
  value,
  onChange,
  placeholder = '选择日期',
  ariaLabel,
  min,
  max,
  disabled,
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [yearMode, setYearMode] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const initial = useMemo(() => {
    const parsed = parseIso(value);
    if (parsed) return { y: parsed.y, m: parsed.m };
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1 };
  }, [value]);

  const [viewY, setViewY] = useState(initial.y);
  const [viewM, setViewM] = useState(initial.m);

  useEffect(() => {
    if (open) {
      setViewY(initial.y);
      setViewM(initial.m);
      setYearMode(false);
    }
  }, [open, initial.y, initial.m]);

  const cells = useMemo(() => {
    const firstDow = (new Date(viewY, viewM - 1, 1).getDay() + 6) % 7; // 周一为 0
    const daysInMonth = new Date(viewY, viewM, 0).getDate();
    const prevDays = new Date(viewY, viewM - 1, 0).getDate();
    const list: { iso: string; day: number; outside: boolean }[] = [];
    for (let i = firstDow - 1; i >= 0; i -= 1) {
      const py = viewM === 1 ? viewY - 1 : viewY;
      const pm = viewM === 1 ? 12 : viewM - 1;
      const pd = prevDays - i;
      list.push({ iso: toIso(py, pm, pd), day: pd, outside: true });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      list.push({ iso: toIso(viewY, viewM, d), day: d, outside: false });
    }
    const rem = list.length % 7 === 0 ? 0 : 7 - (list.length % 7);
    for (let d = 1; d <= rem; d += 1) {
      const ny = viewM === 12 ? viewY + 1 : viewY;
      const nm = viewM === 12 ? 1 : viewM + 1;
      list.push({ iso: toIso(ny, nm, d), day: d, outside: true });
    }
    return list;
  }, [viewY, viewM]);

  const years = useMemo(() => {
    const nowY = new Date().getFullYear();
    const arr: number[] = [];
    for (let y = nowY + 2; y >= 1925; y -= 1) arr.push(y);
    return arr;
  }, []);

  const stepMonth = (delta: number) => {
    let nm = viewM + delta;
    let ny = viewY;
    if (nm < 1) {
      nm = 12;
      ny -= 1;
    } else if (nm > 12) {
      nm = 1;
      ny += 1;
    }
    setViewY(ny);
    setViewM(nm);
  };

  const today = todayIso();
  const parsedVal = parseIso(value);
  const display = parsedVal
    ? `${parsedVal.y}-${String(parsedVal.m).padStart(2, '0')}-${String(parsedVal.d).padStart(2, '0')}`
    : '';

  const isDisabledDay = (iso: string) => {
    if (min && iso < min) return true;
    if (max && iso > max) return true;
    return false;
  };

  return (
    <div className="ap-pk-wrap" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className={`ap-pk-trigger${open ? ' is-open' : ''}${!display ? ' is-placeholder' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ap-pk-val">{display || placeholder}</span>
        <Calendar size={16} strokeWidth={1.9} className="ap-pk-cal-ic" aria-hidden="true" />
      </button>

      <PickerPortal
        anchorRef={wrapRef}
        open={open}
        onClose={close}
        minWidth={296}
        estimatedHeight={340}
        className="ap-pk-pop ap-pk-cal"
        role="dialog"
        ariaLabel={ariaLabel ?? '选择日期'}
      >
        <div className="ap-cal-head">
          <button type="button" className="ap-cal-ym" onClick={() => setYearMode((v) => !v)} aria-expanded={yearMode}>
            <span>
              {viewY} 年 {viewM} 月
            </span>
            <ChevronDown size={14} strokeWidth={2.2} className={yearMode ? 'is-up' : ''} />
          </button>
          {!yearMode && (
            <div className="ap-cal-nav">
              <button type="button" aria-label="上个月" onClick={() => stepMonth(-1)}>
                <ChevronLeft size={16} strokeWidth={2.2} />
              </button>
              <button type="button" aria-label="下个月" onClick={() => stepMonth(1)}>
                <ChevronRight size={16} strokeWidth={2.2} />
              </button>
            </div>
          )}
        </div>

        {yearMode ? (
          <div className="ap-cal-years">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                className={y === viewY ? 'is-on' : ''}
                onClick={() => {
                  setViewY(y);
                  setYearMode(false);
                }}
              >
                {y}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="ap-cal-weeks" aria-hidden="true">
              {WEEK_HEADS.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="ap-cal-grid">
              {cells.map((c) => {
                const sel = c.iso === value;
                const isToday = c.iso === today;
                const dis = isDisabledDay(c.iso);
                return (
                  <button
                    key={c.iso}
                    type="button"
                    disabled={dis}
                    className={`ap-cal-day${c.outside ? ' is-out' : ''}${isToday ? ' is-today' : ''}${sel ? ' is-sel' : ''}`}
                    onClick={() => {
                      onChange(c.iso);
                      setOpen(false);
                    }}
                  >
                    {c.day}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="ap-cal-foot">
          <button
            type="button"
            className="ap-cal-clear"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
          >
            清除
          </button>
          <button
            type="button"
            className="ap-cal-today"
            disabled={isDisabledDay(today)}
            onClick={() => {
              onChange(today);
              setOpen(false);
            }}
          >
            今天
          </button>
        </div>
      </PickerPortal>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

/** 苹果液态玻璃时间选择器：替代原生 <input type="time">，双列「时 / 分」平滑选择 */
export function AppleTimePicker({
  value,
  onChange,
  placeholder = '选择时间',
  ariaLabel,
  disabled,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hColRef = useRef<HTMLDivElement>(null);
  const mColRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const [hh, mm] = useMemo(() => {
    const m = /^(\d{2}):(\d{2})/.exec((value || '').trim());
    return m ? [m[1], m[2]] : ['08', '00'];
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const scrollToOn = (col: HTMLDivElement | null) => {
      const el = col?.querySelector<HTMLElement>('.is-on');
      if (col && el) col.scrollTop = Math.max(0, el.offsetTop - col.clientHeight / 2 + el.clientHeight / 2);
    };
    requestAnimationFrame(() => {
      scrollToOn(hColRef.current);
      scrollToOn(mColRef.current);
    });
  }, [open]);

  return (
    <div className="ap-pk-wrap" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className={`ap-pk-trigger${open ? ' is-open' : ''}${!value ? ' is-placeholder' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ap-pk-val">{value || placeholder}</span>
        <Clock size={16} strokeWidth={1.9} className="ap-pk-cal-ic" aria-hidden="true" />
      </button>

      <PickerPortal
        anchorRef={wrapRef}
        open={open}
        onClose={close}
        minWidth={220}
        estimatedHeight={280}
        className="ap-pk-pop ap-pk-time"
        role="dialog"
        ariaLabel={ariaLabel ?? '选择时间'}
      >
        <div className="ap-time-heads" aria-hidden="true">
          <span>时</span>
          <span>分</span>
        </div>
        <div className="ap-time-cols">
          <div className="ap-time-col" ref={hColRef}>
            {HOURS.map((h) => (
              <button key={h} type="button" className={h === hh ? 'is-on' : ''} onClick={() => onChange(`${h}:${mm}`)}>
                {h}
              </button>
            ))}
          </div>
          <div className="ap-time-col" ref={mColRef}>
            {MINUTES.map((m) => (
              <button key={m} type="button" className={m === mm ? 'is-on' : ''} onClick={() => onChange(`${hh}:${m}`)}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="ap-time-foot">
          <span className="ap-time-preview">
            {hh}:{mm}
          </span>
          <button type="button" className="ap-time-done" onClick={() => setOpen(false)}>
            完成
          </button>
        </div>
      </PickerPortal>
    </div>
  );
}

function nowDateTimeLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:${mi}`;
}

/** 苹果液态玻璃日期时间选择器：替代原生 <input type="datetime-local">，支持日历 + 时分双列平滑切换 */
export function AppleDateTimePicker({
  value,
  onChange,
  min,
  max,
  placeholder = '选择日期和时间',
  ariaLabel,
  disabled,
}: {
  value: string;
  onChange: (dt: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'date' | 'time'>('date');
  const wrapRef = useRef<HTMLDivElement>(null);
  const hColRef = useRef<HTMLDivElement>(null);
  const mColRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const fallback = useMemo(() => nowDateTimeLocal(), []);
  const raw = value?.includes('T') ? value : fallback;
  const datePart = raw.slice(0, 10);
  const timePart = raw.slice(11, 16) || '08:00';
  const [hh, mm] = timePart.split(':');

  const today = useMemo(() => todayIso(), []);
  const parsed = useMemo(() => parseIso(datePart), [datePart]);
  const [viewY, setViewY] = useState(() => parsed?.y ?? Number(today.slice(0, 4)));
  const [viewM, setViewM] = useState(() => parsed?.m ?? Number(today.slice(5, 7)) - 1);

  useEffect(() => {
    if (open && parsed) {
      setViewY(parsed.y);
      setViewM(parsed.m);
    }
  }, [open, parsed]);

  useEffect(() => {
    if (!open || tab !== 'time') return;
    const scrollToOn = (col: HTMLDivElement | null) => {
      const el = col?.querySelector<HTMLElement>('.is-on');
      if (col && el) col.scrollTop = Math.max(0, el.offsetTop - col.clientHeight / 2 + el.clientHeight / 2);
    };
    requestAnimationFrame(() => {
      scrollToOn(hColRef.current);
      scrollToOn(mColRef.current);
    });
  }, [open, tab]);

  const cells = useMemo(() => {
    const first = new Date(viewY, viewM, 1);
    const startDow = first.getDay();
    const daysInM = new Date(viewY, viewM + 1, 0).getDate();
    const prevDays = new Date(viewY, viewM, 0).getDate();
    const list: { iso: string; day: number; out: boolean }[] = [];
    for (let i = startDow - 1; i >= 0; i--) {
      const d = prevDays - i;
      const py = viewM === 0 ? viewY - 1 : viewY;
      const pm = viewM === 0 ? 11 : viewM - 1;
      list.push({ iso: toIso(py, pm, d), day: d, out: true });
    }
    for (let d = 1; d <= daysInM; d++) {
      list.push({ iso: toIso(viewY, viewM, d), day: d, out: false });
    }
    while (list.length < 42) {
      const d = list.length - (startDow + daysInM) + 1;
      const ny = viewM === 11 ? viewY + 1 : viewY;
      const nm = viewM === 11 ? 0 : viewM + 1;
      list.push({ iso: toIso(ny, nm, d), day: d, out: true });
    }
    return list;
  }, [viewY, viewM]);

  const minDate = min ? min.slice(0, 10) : undefined;
  const maxDate = max ? max.slice(0, 10) : undefined;

  const shiftMonth = (delta: number) => {
    let nm = viewM + delta;
    let ny = viewY;
    if (nm < 0) {
      nm = 11;
      ny -= 1;
    } else if (nm > 11) {
      nm = 0;
      ny += 1;
    }
    setViewY(ny);
    setViewM(nm);
  };

  const display = value ? `${datePart} ${timePart}` : '';

  return (
    <div className="ap-pk-wrap" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className={`ap-pk-trigger${open ? ' is-open' : ''}${!value ? ' is-placeholder' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ap-pk-val">{display || placeholder}</span>
        <Calendar size={16} strokeWidth={1.9} className="ap-pk-cal-ic" aria-hidden="true" />
      </button>

      <PickerPortal
        anchorRef={wrapRef}
        open={open}
        onClose={close}
        minWidth={296}
        estimatedHeight={380}
        className="ap-pk-pop ap-pk-dt"
        role="dialog"
        ariaLabel={ariaLabel ?? '选择日期和时间'}
      >
        <div className="ap-dt-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'date'}
            className={tab === 'date' ? 'is-on' : ''}
            onClick={() => setTab('date')}
          >
            <Calendar size={14} strokeWidth={2.1} aria-hidden="true" />
            {datePart}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'time'}
            className={tab === 'time' ? 'is-on' : ''}
            onClick={() => setTab('time')}
          >
            <Clock size={14} strokeWidth={2.1} aria-hidden="true" />
            {timePart}
          </button>
        </div>

        {tab === 'date' ? (
          <>
            <div className="ap-cal-head">
              <button type="button" className="ap-cal-nav" aria-label="上个月" onClick={() => shiftMonth(-1)}>
                <ChevronLeft size={16} strokeWidth={2.2} />
              </button>
              <span className="ap-cal-ym">
                {viewY} 年 {viewM + 1} 月
              </span>
              <button type="button" className="ap-cal-nav" aria-label="下个月" onClick={() => shiftMonth(1)}>
                <ChevronRight size={16} strokeWidth={2.2} />
              </button>
            </div>
            <div className="ap-cal-week" aria-hidden="true">
              {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="ap-cal-grid">
              {cells.map((c) => {
                const isSel = c.iso === datePart;
                const isToday = c.iso === today;
                const blocked = (minDate && c.iso < minDate) || (maxDate && c.iso > maxDate);
                return (
                  <button
                    key={c.iso}
                    type="button"
                    disabled={Boolean(blocked)}
                    className={`ap-cal-day${c.out ? ' is-out' : ''}${isToday ? ' is-today' : ''}${isSel ? ' is-sel' : ''}`}
                    onClick={() => {
                      onChange(`${c.iso}T${timePart}`);
                      setTab('time');
                    }}
                  >
                    {c.day}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="ap-time-heads" aria-hidden="true">
              <span>时</span>
              <span>分</span>
            </div>
            <div className="ap-time-cols">
              <div className="ap-time-col" ref={hColRef}>
                {HOURS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    className={h === hh ? 'is-on' : ''}
                    onClick={() => onChange(`${datePart}T${h}:${mm}`)}
                  >
                    {h}
                  </button>
                ))}
              </div>
              <div className="ap-time-col" ref={mColRef}>
                {MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={m === mm ? 'is-on' : ''}
                    onClick={() => onChange(`${datePart}T${hh}:${m}`)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="ap-time-foot">
          <button
            type="button"
            className="ap-cal-today"
            onClick={() => {
              onChange(nowDateTimeLocal());
              setOpen(false);
            }}
          >
            此刻
          </button>
          <button type="button" className="ap-time-done" onClick={() => setOpen(false)}>
            完成
          </button>
        </div>
      </PickerPortal>
    </div>
  );
}
