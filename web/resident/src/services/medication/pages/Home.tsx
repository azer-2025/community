import {
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  PencilLine,
  PhoneCall,
  RefreshCw,
  Sparkles,
  Stethoscope,
  Users,
} from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import '../../../components/family-glass.css';
import { askButler, sendToHealthAsk } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import '../../bills/bills.css';
import {
  agree,
  type Consent,
  doseText,
  getConsent,
  getMeds,
  getMonth,
  getPeople,
  getToday,
  type Med,
  type MonthDay,
  type Person,
  TIMINGS,
  type Today,
  take,
} from '../api';
import { hueOf, iconOf, MedIcon, stagger } from '../look';
import '../medication-calendar.css';
import { usePatient } from '../patient';

export const BASE = '/s/medication';
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const RING_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const PEEL_MS = 640;

const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;

type SortMode = 'date' | 'med' | 'box';

export function medLine(m: Med) {
  if (m.as_needed) return `${doseText(m.dose, m.dose_unit)} · 必要时吃`;
  return `${doseText(m.dose, m.dose_unit)} · 每天 ${m.times_per_day} 次 · ${m.times.join('、')}`;
}

export function courseOf(m: Med) {
  if (!m.end_date) return null;
  const day = (d: string) => Date.parse(`${d}T00:00:00+08:00`) / 86_400_000;
  const today = day(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  const total = day(m.end_date) - day(m.start_date) + 1;
  const left = Math.max(0, day(m.end_date) - today + 1);
  return { total, left, ratio: Math.min(1, Math.max(0, (total - left) / total)) };
}

/** 1:1 复刻视频数字滚轮跳动（Odometer） */
function RollingNumber({ value }: { value: number }) {
  const text = String(Math.max(0, Math.round(value)));
  const slots = Array.from(text, (ch, pos) => ({ key: `p-${text.length - pos}`, digit: Number(ch) }));
  return (
    <span className="mc-odometer">
      {slots.map((s) => (
        <span key={s.key} className="mc-digit-slot">
          <span className="mc-digit-reel" style={{ transform: `translateY(-${s.digit * 1.08}em)` }}>
            {DIGITS.map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

function Agree({ consent, onAgreed }: { consent: Consent; onAgreed: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    agree().then(
      () => {
        toast('好的，开始提醒您吃药');
        onAgreed();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-card md-agree md-a-in" style={stagger(0)}>
      <Emoji e="🔒" size={32} tile={60} color="#111111" className="md-agree-ic" />
      <h2>用药提醒要保存这些</h2>
      <p>用来按时提醒您吃药。只有您、同住的家人和老人档案里您授权的家属能看到。</p>
      <ol>
        {consent.items.map((it, i) => (
          <li key={it}>
            <i>{i + 1}</i>
            {it}
          </li>
        ))}
      </ol>
      <p className="md-sub">药盒照片认完就删，不保存。药的识别只帮您录入，吃法以说明书和医生说的为准。</p>
      <Button block loading={busy} onClick={go}>
        同意，开始用
      </Button>
      <Button block kind="ghost" onClick={() => navigate('/', { replace: true })}>
        先不用
      </Button>
    </div>
  );
}

const WHO_PASTELS = [
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#E7E0F6', fg: '#5B3A9E' },
  { bg: '#D6F3E7', fg: '#0F6B46' },
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#FCE4D4', fg: '#A83F0E' },
] as const;

function whoTone(name: string) {
  let v = 0;
  for (const c of name) v = (v * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return WHO_PASTELS[v % WHO_PASTELS.length];
}

function WhoSwitcher({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  if (people.length <= 1) return null;
  const active = people.find((p) => (p.me ? current === undefined : current === p.id)) ?? people[0];
  const tone = whoTone(active.name);

  const pick = (p: Person) => {
    setOpen(false);
    if (!p.agreed && !p.me) {
      toast(`${p.name}还没同意使用用药提醒，要本人在自己手机上打开点一次同意`, 'err');
      return;
    }
    navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true });
  };

  return (
    <div className="mc-who-bar">
      <div className="mc-who-wrap" ref={wrapRef}>
        <button type="button" className="mc-who-pill" onClick={() => setOpen((o) => !o)}>
          <span className="mc-who-av" style={{ background: tone.bg, color: tone.fg }}>
            {Array.from(active.name)[0]}
          </span>
          <span>{active.me ? '我的用药' : `${active.name}的用药`}</span>
          <ChevronDown size={14} strokeWidth={2.2} />
        </button>
        <div className={`mc-who-menu${open ? ' is-open' : ''}`}>
          {people.map((p) => {
            const t = whoTone(p.name);
            const cur = p.me ? current === undefined : current === p.id;
            return (
              <button key={p.id} type="button" className={`mc-who-opt${cur ? ' is-cur' : ''}`} onClick={() => pick(p)}>
                <span className="mc-who-av" style={{ background: t.bg, color: t.fg }}>
                  {Array.from(p.name)[0]}
                </span>
                <span>{p.me ? `${p.name}（我）` : p.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface GridCell {
  key: string;
  date: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  info?: MonthDay;
}

function buildMonthGrid(year: number, month: number, todayIso: string, days: MonthDay[]): GridCell[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const prevMonthDays = new Date(year, month - 1, 0).getDate();
  const startDow = first.getDay() === 0 ? 6 : first.getDay() - 1;
  const totalCells = startDow + daysInMonth > 35 ? 42 : 35;

  const cells: GridCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dayNum = i - startDow + 1;
    if (dayNum < 1) {
      cells.push({ key: `p-${i}`, date: '', day: prevMonthDays + dayNum, inMonth: false, isToday: false });
    } else if (dayNum > daysInMonth) {
      cells.push({ key: `n-${i}`, date: '', day: dayNum - daysInMonth, inMonth: false, isToday: false });
    } else {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      cells.push({
        key: iso,
        date: iso,
        day: dayNum,
        inMonth: true,
        isToday: iso === todayIso,
        info: byDate.get(iso),
      });
    }
  }
  return cells;
}

function CalendarSheetContent({
  year,
  month,
  cells,
  medById,
  pickedDate,
  interactive,
  onPrev,
  onNext,
  onPick,
}: {
  year: number;
  month: number;
  cells: GridCell[];
  medById: Map<number, Med>;
  pickedDate: string | null;
  interactive: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onPick?: (iso: string) => void;
}) {
  return (
    <>
      <div className="mc-cal-head">
        <h2 className="mc-cal-title">
          <span>{month}月</span>
          <span className="mc-cal-year">{year}</span>
        </h2>
        <div className="mc-cal-nav">
          <button type="button" className="mc-nav-btn" aria-label="上个月" disabled={!interactive} onClick={onPrev}>
            <ChevronLeft size={18} strokeWidth={2.2} />
          </button>
          <button type="button" className="mc-nav-btn" aria-label="下个月" disabled={!interactive} onClick={onNext}>
            <ChevronRight size={18} strokeWidth={2.2} />
          </button>
        </div>
      </div>

      <div className="mc-weekdays" aria-hidden="true">
        {WEEK_LABELS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="mc-grid">
        {cells.map((cell) => {
          const info = cell.info;
          const showTile = Boolean(cell.inMonth && info?.marker && info.meds.length > 0);
          const leadMed = info?.meds[0];
          const isPicked = Boolean(interactive && cell.inMonth && pickedDate === cell.date);
          const tilt = cell.day % 2 === 0 ? '-5deg' : '5deg';

          return (
            <button
              key={cell.key}
              type="button"
              disabled={!interactive || !cell.inMonth}
              className={`mc-cell${cell.inMonth ? '' : ' is-out'}${cell.isToday ? ' is-today' : ''}${isPicked ? ' is-picked' : ''}`}
              aria-label={cell.inMonth ? `${month}月${cell.day}日` : undefined}
              onClick={() => {
                if (interactive && cell.inMonth && onPick) onPick(cell.date);
              }}
            >
              {showTile && leadMed ? (
                <span
                  className={`mc-day-tile${cell.isToday ? ' is-today-ring' : ''}`}
                  style={{ background: hueOf(leadMed.name), '--tilt': tilt } as CSSProperties}
                >
                  <span className="mc-day-tile-emoji" aria-hidden="true">
                    {iconOf(medById.get(leadMed.id)?.dose_unit ?? '', leadMed.route)}
                  </span>
                  <span className="mc-day-badge">
                    {info?.marker === 'taken' && <Check size={9} strokeWidth={3.2} className="mc-badge-chk" />}
                    {info?.marker === 'refill' && <i className="mc-badge-dot is-refill" aria-hidden="true" />}
                    {info?.marker === 'missed' && <i className="mc-badge-dot is-missed" aria-hidden="true" />}
                    <span>{cell.day}</span>
                  </span>
                </span>
              ) : (
                <>
                  <span className="mc-day-num">{cell.day}</span>
                  {cell.inMonth && info && info.total > 0 && <i className="mc-tiny-dot" aria-hidden="true" />}
                </>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

function ListSkeleton() {
  return (
    <Skeleton style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 12 }}>
      <Sk w={140} h={46} r={14} style={{ margin: '0 auto' }} />
      <Sk w="100%" h={320} r={26} />
      <Sk w="100%" h={56} r={16} />
      <Sk w="100%" h={56} r={16} />
    </Skeleton>
  );
}

interface FlipSnapshot {
  id: number;
  dir: 'next' | 'prev';
  year: number;
  month: number;
  cells: GridCell[];
  progress: number;
}

function Board({
  id,
  qs,
  people,
  refreshTick,
}: {
  id: number | undefined;
  qs: string;
  people: Person[] | undefined;
  refreshTick: number;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const nowCn = useMemo(() => {
    const iso = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const [y, m] = iso.split('-').map(Number);
    return { y, m, iso };
  }, []);

  const [ym, setYm] = useState(() => ({ year: nowCn.y, month: nowCn.m }));
  const [flip, setFlip] = useState<FlipSnapshot | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('date');
  const [sortOpen, setSortOpen] = useState(false);
  const [takingAt, setTakingAt] = useState<string | null>(null);
  const sortRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);

  const [today, reloadToday, todayErr] = useLoad(() => getToday(id), [id, refreshTick]);
  const [meds, reloadMeds, medsErr] = useLoad(() => getMeds(id), [id, refreshTick]);
  const [cal, reloadCal] = useLoad(() => getMonth(ym.year, ym.month, id), [ym.year, ym.month, id, refreshTick]);

  useEffect(() => {
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  useEffect(() => {
    if (!sortOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!sortRef.current?.contains(e.target as Node)) setSortOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [sortOpen]);

  const todayIso = cal?.today ?? today?.date ?? nowCn.iso;
  const cells = useMemo(
    () => buildMonthGrid(ym.year, ym.month, todayIso, cal?.days ?? []),
    [ym.year, ym.month, todayIso, cal?.days],
  );

  const shiftMonth = (delta: number) => {
    cancelAnimationFrame(rafRef.current);
    const nextM = ym.month + delta;
    const target =
      nextM > 12
        ? { year: ym.year + 1, month: 1 }
        : nextM < 1
          ? { year: ym.year - 1, month: 12 }
          : { year: ym.year, month: nextM };

    const dir: 'next' | 'prev' = delta > 0 ? 'next' : 'prev';
    const snapBase =
      dir === 'next'
        ? { id: Date.now(), dir, year: ym.year, month: ym.month, cells }
        : {
            id: Date.now(),
            dir,
            year: target.year,
            month: target.month,
            cells: buildMonthGrid(target.year, target.month, todayIso, []),
          };

    setPickedDate(null);
    setYm(target);

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFlip(null);
      return;
    }

    const startAt = performance.now();
    const tick = (now: number) => {
      const raw = Math.min(1, (now - startAt) / PEEL_MS);
      if (raw >= 1) {
        setFlip(null);
        return;
      }
      setFlip({ ...snapBase, progress: raw });
      rafRef.current = requestAnimationFrame(tick);
    };
    setFlip({ ...snapBase, progress: 0 });
    rafRef.current = requestAnimationFrame(tick);
  };

  const todayTotal = today?.slots.length ?? 0;
  const todayTaken = today?.slots.filter((s) => s.state === 'taken').length ?? 0;
  const isCurMonth = cal ? cal.is_current_month : ym.year === nowCn.y && ym.month === nowCn.m;
  const isPastMonth = ym.year < nowCn.y || (ym.year === nowCn.y && ym.month < nowCn.m);

  const heroNum = isCurMonth
    ? (cal?.remaining_doses ?? Math.max(0, todayTotal - todayTaken))
    : isPastMonth
      ? (cal?.taken_doses ?? 0)
      : (cal?.planned_doses ?? 0);

  const heroSub = isCurMonth
    ? `本月剩余服药 · 已服 ${cal?.taken_doses ?? todayTaken} 次`
    : isPastMonth
      ? `${ym.month}月累计已服`
      : `${ym.month}月计划服药`;

  const handleTake = async (at: string) => {
    if (takingAt) return;
    setTakingAt(at);
    try {
      await take(at, id);
      toast(`已打卡 ${at} 服药`);
      reloadToday();
      reloadCal();
      reloadMeds();
    } catch (e) {
      toast(e instanceof Error ? e.message : '打卡失败，请重试', 'err');
    } finally {
      setTakingAt(null);
    }
  };

  const pickedDayInfo = useMemo(
    () => (pickedDate ? (cal?.days.find((d) => d.date === pickedDate) ?? null) : null),
    [pickedDate, cal?.days],
  );

  const medById = useMemo(() => new Map((meds ?? []).map((m) => [m.id, m])), [meds]);
  const sortLabel = sortMode === 'date' ? '按时间' : sortMode === 'med' ? '按药品' : '我的药箱';
  const error = todayErr || medsErr;

  return (
    <>
      <div className="r-scroll mc-scroll">
        {people && <WhoSwitcher people={people} current={id} />}

        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              reloadToday();
              reloadMeds();
              reloadCal();
            }}
          />
        ) : !today && !meds ? (
          <ListSkeleton />
        ) : (
          <>
            {/* 1. 顶部居中超大号滚动数字 */}
            <section className="mc-hero">
              <div className="mc-hero-num">
                <RollingNumber value={heroNum} />
                <span className="mc-hero-unit">次</span>
              </div>
              <p key={heroSub} className="mc-hero-sub">
                {heroSub}
              </p>
            </section>

            {/* 2. 60fps 真实纸张卷曲翻页活页台历（1:1 复刻视频 00:02.833–00:03.500） */}
            <section className="mc-desk-stage" aria-label="用药月历">
              <div className="mc-rings" aria-hidden="true">
                {RING_SLOTS.map((r) => (
                  <span key={r} className="mc-ring" />
                ))}
              </div>

              <div className="mc-desk-stack">
                {/* 底层页面 */}
                <div className="mc-sheet-base">
                  <CalendarSheetContent
                    year={ym.year}
                    month={ym.month}
                    cells={cells}
                    medById={medById}
                    pickedDate={pickedDate}
                    interactive={!flip}
                    onPrev={() => shiftMonth(-1)}
                    onNext={() => shiftMonth(1)}
                    onPick={(iso) => setPickedDate((cur) => (cur === iso ? null : iso))}
                  />
                </div>

                {/* 60fps 纸张从底部卷起 → 翻过顶部线圈折叠消失 */}
                {flip &&
                  (() => {
                    const t = flip.dir === 'next' ? flip.progress : 1 - flip.progress;
                    const split = 0.58;
                    const inPeel = t <= split;
                    const peelP = inPeel ? easeInOutCubic(t / split) : 1;
                    const overQ = inPeel ? 0 : easeOutCubic((t - split) / (1 - split));
                    const curlH = Math.round(18 + Math.sin(peelP * Math.PI) * 92 + peelP * 44);
                    const overH = Math.round(154 * (1 - overQ * 0.86));
                    const overOpacity = overQ < 0.62 ? 1 : Math.max(0, 1 - (overQ - 0.62) / 0.38);

                    return (
                      <>
                        {inPeel && (
                          <div
                            className="mc-sheet-peel"
                            aria-hidden="true"
                            style={{ clipPath: `inset(0 0 ${(peelP * 100).toFixed(2)}% 0 round 24px)` }}
                          >
                            <CalendarSheetContent
                              year={flip.year}
                              month={flip.month}
                              cells={flip.cells}
                              medById={medById}
                              pickedDate={null}
                              interactive={false}
                            />
                          </div>
                        )}
                        {inPeel && peelP > 0.01 && (
                          <div
                            className="mc-curl-cylinder"
                            aria-hidden="true"
                            style={{
                              bottom: `${(peelP * 100).toFixed(2)}%`,
                              height: `${curlH}px`,
                              transform: `translateY(${Math.round(curlH * 0.22)}px) scaleX(${(1 + Math.sin(peelP * Math.PI) * 0.018).toFixed(4)})`,
                            }}
                          />
                        )}
                        {!inPeel && overOpacity > 0.01 && (
                          <div
                            className="mc-curl-over"
                            aria-hidden="true"
                            style={{
                              height: `${overH}px`,
                              opacity: overOpacity,
                              transform: `perspective(880px) rotateX(${(overQ * 74).toFixed(1)}deg) scaleX(${(1 - overQ * 0.03).toFixed(4)})`,
                            }}
                          />
                        )}
                      </>
                    );
                  })()}
              </div>
            </section>

            {/* 3. 底部清爽无边框待服清单（1:1 复刻 Upcoming + 排序下拉） */}
            <section aria-label="待服清单">
              <div className="mc-list-head">
                <div className="mc-list-title-wrap">
                  <h3 className="mc-list-title">
                    {pickedDate
                      ? `${Number(pickedDate.slice(5, 7))}月${Number(pickedDate.slice(8, 10))}日安排`
                      : sortMode === 'box'
                        ? '我的药箱'
                        : '待服清单'}
                  </h3>
                  {pickedDate && (
                    <button type="button" className="mc-reset-chip" onClick={() => setPickedDate(null)}>
                      看全部
                    </button>
                  )}
                </div>

                <div className="mc-sort-wrap" ref={sortRef}>
                  <button type="button" className="mc-sort-pill" onClick={() => setSortOpen((o) => !o)}>
                    <span>{sortLabel}</span>
                    <ChevronDown size={13} strokeWidth={2.4} />
                  </button>
                  {sortOpen && (
                    <div className="mc-sort-menu">
                      {(
                        [
                          { k: 'date', label: '按时间' },
                          { k: 'med', label: '按药品' },
                          { k: 'box', label: '我的药箱' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.k}
                          type="button"
                          className={`mc-sort-opt${sortMode === opt.k ? ' is-on' : ''}`}
                          onClick={() => {
                            setSortMode(opt.k);
                            setPickedDate(null);
                            setSortOpen(false);
                          }}
                        >
                          <span>{opt.label}</span>
                          {sortMode === opt.k && <Check size={13} strokeWidth={2.5} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {pickedDate && pickedDate !== todayIso ? (
                <div className="mc-rows">
                  {pickedDayInfo && pickedDayInfo.meds.length > 0 ? (
                    pickedDayInfo.meds.map((mb, i) => {
                      const full = medById.get(mb.id);
                      const tag =
                        pickedDayInfo.marker === 'refill'
                          ? '预计续药'
                          : pickedDayInfo.marker === 'taken'
                            ? '已服完'
                            : pickedDayInfo.marker === 'missed'
                              ? '有漏服'
                              : `${pickedDayInfo.total} 次`;
                      return (
                        <Link
                          key={mb.id}
                          to={`${BASE}/meds/${mb.id}${qs}`}
                          className="mc-row"
                          style={{ '--i': i } as CSSProperties}
                        >
                          <MedIcon name={mb.name} unit={full?.dose_unit ?? ''} route={mb.route} size={40} />
                          <div className="mc-row-meta">
                            <b>{mb.name}</b>
                            <small>{full ? medLine(full) : tag}</small>
                          </div>
                          <div className="mc-row-right">
                            <span className="mc-row-val">{tag}</span>
                          </div>
                        </Link>
                      );
                    })
                  ) : (
                    <div className="mc-empty">
                      <b>当日无用药安排</b>
                      <small>点击带图标日期或点「看全部」返回清单</small>
                    </div>
                  )}
                </div>
              ) : sortMode === 'box' || sortMode === 'med' ? (
                <div className="mc-rows">
                  {meds && meds.length > 0 ? (
                    meds.map((m, i) => (
                      <Link
                        key={m.id}
                        to={`${BASE}/meds/${m.id}${qs}`}
                        className="mc-row"
                        style={{ '--i': i } as CSSProperties}
                      >
                        <MedIcon name={m.name} unit={m.dose_unit} route={m.route} size={40} />
                        <div className="mc-row-meta">
                          <b>{m.name}</b>
                          <small>{medLine(m)}</small>
                        </div>
                        <div className="mc-row-right">
                          <span className="mc-row-val">
                            {m.supply ? `剩 ${m.supply.days_left} 天` : m.times[0] || '按需'}
                          </span>
                        </div>
                      </Link>
                    ))
                  ) : (
                    <div className="mc-empty">
                      <b>药箱还是空的</b>
                      <small>点下方「拍药盒加药」自动识别药品与服药时间</small>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mc-rows">
                  {today && today.slots.length > 0 ? (
                    today.slots.map((slot: Today['slots'][number], i) => {
                      const first = slot.items[0];
                      const title = slot.items.length === 1 ? first.name : `${first.name} 等 ${slot.items.length} 种`;
                      const sub = `${slot.at} · ${TIMINGS[first.timing] || '按时服药'} · ${doseText(first.dose, first.dose_unit)}`;
                      const isTaken = slot.state === 'taken';
                      const isMissed = slot.state === 'missed';

                      return (
                        <div key={slot.at} className="mc-row" style={{ '--i': i } as CSSProperties}>
                          <MedIcon
                            name={first.name}
                            unit={first.dose_unit}
                            route={medById.get(first.medication_id)?.route ?? ''}
                            size={40}
                          />
                          <div className="mc-row-meta">
                            <b>{title}</b>
                            <small>{sub}</small>
                          </div>
                          <div className="mc-row-right">
                            {isTaken ? (
                              <span className="mc-done-pill">
                                <Check size={13} strokeWidth={2.8} />
                                已服
                              </span>
                            ) : isMissed ? (
                              <button
                                type="button"
                                className="mc-take-btn"
                                disabled={takingAt === slot.at}
                                onClick={() => handleTake(slot.at)}
                              >
                                补记
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="mc-take-btn"
                                disabled={takingAt === slot.at}
                                onClick={() => handleTake(slot.at)}
                              >
                                {takingAt === slot.at ? '记录中…' : '打卡已服'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="mc-empty">
                      <b>今天暂无待服药计划</b>
                      <small>点击下方「拍药盒加药」或「手动填」建立按时服药提醒</small>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {!error && (
        <div className="mc-dock">
          <button type="button" className="mc-dock-ghost" onClick={() => navigate(`${BASE}/add${qs}`)}>
            <PencilLine size={17} strokeWidth={2.1} />
            手动填
          </button>
          <button type="button" className="mc-dock-primary" onClick={() => navigate(`${BASE}/scan${qs}`)}>
            <Camera size={17} strokeWidth={2.1} />
            拍药盒加药
          </button>
        </div>
      )}
    </>
  );
}

/** 用药提醒首页：1:1 复刻视频真实 3D 翻页活页台历 + 全站统一苹果三栏顶栏 */
export default function Home() {
  const { id, qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [refreshTick, setRefreshTick] = useState(0);
  const [consent, reloadConsent, consentErr] = useLoad(getConsent, []);
  const [people] = useLoad(getPeople, []);
  const viewing = id === undefined ? undefined : people?.find((p) => p.id === id);
  const ready = id !== undefined || consent?.agreed;

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai-butler',
      label: '问 AI 管家用药提醒',
      icon: <Sparkles size={16} strokeWidth={2} />,
      onClick: () =>
        askButler(navigate, {
          prompt: `我在管理${viewing ? `${viewing.name}` : '自己'}的日常用药，帮我整理一下服药时间安排和避免漏服的小建议。`,
          source: { kind: 'link', label: '用药提醒', to: `${BASE}/${qs}` },
        }),
    },
    {
      key: 'ai-health',
      label: '漏服/不适问 AI 问诊',
      icon: <Stethoscope size={16} strokeWidth={2} />,
      onClick: () =>
        sendToHealthAsk(navigate, {
          prompt: `${viewing ? `${viewing.name}` : '我'}在按计划吃药，如果漏服一次或者服药后有点不舒服，该怎么处理？`,
          source: { kind: 'link', label: '用药提醒', to: `${BASE}/${qs}` },
        }),
    },
    {
      key: 'scan',
      label: '拍药盒加药',
      icon: <Camera size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/scan${qs}`),
    },
    {
      key: 'add',
      label: '手动填加药',
      icon: <PencilLine size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/add${qs}`),
    },
    {
      key: 'family',
      label: '谁能看',
      icon: <Users size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => navigate(`${BASE}/family${qs}`),
    },
    {
      key: 'voice',
      label: '电话提醒',
      icon: <PhoneCall size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/voice${qs}`),
    },
    {
      key: 'refresh',
      label: '刷新用药月历',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        setRefreshTick((n) => n + 1);
        toast('已刷新用药月历');
      },
    },
  ];

  return (
    <div className="r-page bl-page mc-page">
      <BillsHeader title="用药提醒" right={ready ? <BillsGlassMenu items={menuItems} /> : undefined} />
      {ready ? (
        <Board key={id ?? 'me'} id={id} qs={qs} people={people} refreshTick={refreshTick} />
      ) : (
        <div className="r-scroll mc-scroll">
          {people && <WhoSwitcher people={people} current={id} />}
          {consentErr ? (
            <ErrorState message={consentErr} onRetry={reloadConsent} />
          ) : consent ? (
            <Agree consent={consent} onAgreed={reloadConsent} />
          ) : (
            <ListSkeleton />
          )}
        </div>
      )}
    </div>
  );
}
