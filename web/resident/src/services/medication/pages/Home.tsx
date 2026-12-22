import {
  AlertTriangle,
  BellRing,
  Camera,
  Check,
  ChevronRight,
  Moon,
  Package,
  PencilLine,
  PhoneCall,
  RefreshCw,
  Shield,
  Sparkles,
  Stethoscope,
  Sun,
  Sunrise,
  Sunset,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import '../../../components/family-glass.css';
import { askButler, sendToHealthAsk } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSlidingSeg } from '../../bills/BillsUi';
import '../../bills/bills.css';
import {
  agree,
  type Consent,
  dayText,
  doseText,
  getConsent,
  getMeds,
  getPeople,
  getToday,
  type Med,
  type Person,
  type SlotState,
  TIMINGS,
  type Today,
  take,
} from '../api';
import { hueOf, MedIcon, stagger } from '../look';
import { usePatient } from '../patient';

export const BASE = '/s/medication';
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const WEEK_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;
const CONFETTI_COLORS = ['#22B567', '#F59E0B', '#8B5CF6', '#EC4899', '#3B82F6', '#FB923C'] as const;

function buildWeekStrip(isoDate?: string) {
  const base = isoDate ? new Date(`${isoDate}T12:00:00+08:00`) : new Date();
  const dow = base.getDay(); // 0=Sun
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(base.getDate() + mondayOffset + i);
    const isToday =
      d.getFullYear() === base.getFullYear() && d.getMonth() === base.getMonth() && d.getDate() === base.getDate();
    return {
      key: `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`,
      label: WEEK_LABELS[i],
      num: d.getDate(),
      isToday,
    };
  });
}

function greetingOf(hm: string) {
  const h = Number(hm.slice(0, 2));
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function periodOf(hm: string) {
  const h = Number(hm.slice(0, 2));
  if (h < 6) return '凌晨';
  if (h < 12) return '上午';
  if (h < 14) return '中午';
  if (h < 18) return '下午';
  return '晚上';
}

function slotVisual(hm: string, taken: boolean, missed: boolean) {
  if (taken) return { bg: '#E6F6EC', fg: '#15803D', Icon: Check };
  if (missed) return { bg: '#FEE2E2', fg: '#DC2626', Icon: AlertTriangle };
  const h = Number(hm.slice(0, 2));
  if (h < 10) return { bg: '#FEF3C7', fg: '#D97706', Icon: Sunrise };
  if (h < 14) return { bg: '#D1FAE5', fg: '#059669', Icon: Sun };
  if (h < 19) return { bg: '#FFEDD5', fg: '#EA580C', Icon: Sunset };
  return { bg: '#EDE9FE', fg: '#7C3AED', Icon: Moon };
}

type Tab = 'today' | 'meds';
const SK_KEYS = ['s1', 's2', 's3'] as const;

const STATE: Record<SlotState, string> = {
  pending: '待吃',
  reminded: '已提醒',
  called: '已电话记录',
  taken: '已吃',
  missed: '未记录',
};
const METHOD: Record<string, string> = { button: '自己点的', phone: '电话里按了 1', family: '家人帮着记的' };

function nowHm() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

const minutes = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};

function untilText(at: string, now: string) {
  const d = minutes(at) - minutes(now);
  if (d <= 0) return '到点了';
  const h = Math.floor(d / 60);
  const m = d % 60;
  return h ? `还有 ${h} 小时${m ? ` ${m} 分` : ''}` : `还有 ${m} 分钟`;
}

function slotNote(s: Today['slots'][number]) {
  if (s.state === 'taken') return METHOD[s.method] ? `${s.taken_at?.slice(11, 16) ?? ''} ${METHOD[s.method]}` : '';
  if (s.state === 'called') return '已记录提醒，未确认电话送达';
  if (s.state === 'reminded') return '已发提醒消息，还没记';
  if (s.state === 'missed') return s.calls ? '电话送达未确认，尚无服药记录' : '到点后一直没记';
  return '';
}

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

/** 第一次使用：本人同意（D-108）。家属替不了，要本人在自己手机上点。 */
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
  { bg: '#E8DCE0', fg: '#623B46' },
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

/** 家人切换器：暖橙渐变细环圆形头像钮 + 右对齐液态玻璃浮层（点击切换家人） */
function Who({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (people.length === 0) return null;
  const active = people.find((p) => (p.me ? current === undefined : current === p.id)) ?? people[0];

  const pick = (p: Person) => {
    setOpen(false);
    if (!p.agreed && !p.me) {
      toast(`${p.name}还没同意使用用药提醒，要本人在自己手机上打开点一次同意`, 'err');
      return;
    }
    navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true });
  };

  return (
    <div className="md-t-who" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className={`md-t-av-btn${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`当前查看 ${active.me ? '我' : active.name}，点击切换家人`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="md-t-av-inner">
          {open ? (
            <X size={18} strokeWidth={2.2} />
          ) : active.me ? (
            <UserRound size={20} strokeWidth={1.9} />
          ) : (
            <b>{active.name.slice(0, 1)}</b>
          )}
        </span>
      </button>

      {open && (
        <div className="fgp-pop is-open md-t-who-pop" role="listbox" aria-label="切换家人">
          <div className="fgp-pop-head">
            <span>切换家人</span>
          </div>
          <div className="fgp-pop-list">
            {people.map((p) => {
              const on = p.me ? current === undefined : current === p.id;
              const muted = !p.agreed && !p.me;
              const tone = whoTone(p.name);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`md-t-who-row${on ? ' is-on' : ''}${muted ? ' is-muted' : ''}`}
                  onClick={() => pick(p)}
                >
                  <span className="fgp-row-av" style={{ background: tone.bg, color: tone.fg }}>
                    {p.name.slice(0, 1)}
                  </span>
                  <span className="fgp-row-tx">
                    <b>{p.me ? '我' : p.name}</b>
                    <small>{p.me ? '本人用药' : p.agreed ? '已授权查看' : '需本人先点同意'}</small>
                  </span>
                  {on && <Check size={16} strokeWidth={2.6} className="md-t-who-check" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="md-a-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {SK_KEYS.map((k) => (
        <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Sk w={42} h={42} r="50%" />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Sk w="60%" h={16} r={6} />
            <Sk w="42%" h={12} r={5} />
          </div>
          <Sk w={52} h={24} r={12} />
        </div>
      ))}
    </Skeleton>
  );
}

function MedRow({ m, qs, i }: { m: Med; qs: string; i: number }) {
  const course = courseOf(m);
  return (
    <li className="md-a-item md-a-in" style={{ '--i': i } as CSSProperties}>
      <Link to={`${BASE}/med/${m.id}${qs}`} className="md-a-row">
        <MedIcon name={m.name} unit={m.dose_unit} route={m.route} size={42} />
        <div className="md-a-meta">
          <span className="md-a-title-line">
            <b>{m.name}</b>
          </span>
          <span className="md-a-desc">{medLine(m)}</span>
          {m.note && <span className="md-a-note">{m.note}</span>}
          {course && (
            <span className="md-course" style={{ marginTop: 4 }}>
              <span className="md-course-bar">
                <i style={{ '--w': course.ratio, '--hue': hueOf(m.name) } as CSSProperties} />
              </span>
              <small>
                {course.left > 0 ? `还剩 ${course.left} 天 · 吃到 ${dayText(m.end_date ?? '')}` : '今天是最后一天'}
              </small>
            </span>
          )}
        </div>
        <ChevronRight size={17} className="md-a-chev" aria-hidden="true" />
      </Link>
    </li>
  );
}

/** 今天的药和在吃的药（1:1 对齐生活缴费纯白苹果风） */
function Board({
  id,
  qs,
  viewing,
  people,
  refreshTick,
}: {
  id?: number;
  qs: string;
  viewing?: Person;
  people?: Person[];
  refreshTick: number;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('today');
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [busyAt, setBusyAt] = useState('');
  const [burstAt, setBurstAt] = useState('');
  const [celebrate, setCelebrate] = useState<string | null>(null);

  const [loaded, reloadToday, todayErr] = useLoad(() => getToday(id), [id, refreshTick]);
  const [fresh, setFresh] = useState<Today>();
  const today = fresh ?? loaded;
  const [meds, reloadMeds, medsErr] = useLoad(() => getMeds(id), [id, refreshTick]);
  const error = todayErr || medsErr;

  const now = nowHm();
  const slots = today?.slots ?? [];
  const allItems = slots.flatMap((s) => s.items);
  const doneCount = allItems.filter((x) => x.status === 'taken').length;
  const totalCount = allItems.length;
  const nextIdx = slots.findIndex((s) => s.at >= now && s.state !== 'taken');
  const nextSlot = nextIdx >= 0 ? slots[nextIdx] : undefined;
  const leftSlots = slots.filter((s) => s.state !== 'taken').length;

  const weekStrip = useMemo(() => buildWeekStrip(today?.date), [today?.date]);
  const weekdayName = useMemo(() => {
    const d = today?.date ? new Date(`${today.date}T12:00:00+08:00`) : new Date();
    return WEEK_FULL[d.getDay()];
  }, [today?.date]);
  const pct = totalCount > 0 ? Math.min(100, Math.round((doneCount / totalCount) * 100)) : 0;
  const ringR = 26;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - pct / 100);

  const mark = (at: string) => {
    setBusyAt(at);
    take(at, id).then(
      (r) => {
        setBusyAt('');
        setFresh(r.today);
        setBurstAt(at);
        window.setTimeout(() => setBurstAt((cur) => (cur === at ? '' : cur)), 720);
        const rem = r.today.slots.filter((s) => s.state !== 'taken').length;
        setCelebrate(
          id
            ? `已帮${viewing?.name ?? '家人'}记下本次服药`
            : rem === 0
              ? '今天的药已全部按时吃完，真棒！'
              : `已记下本次服药，今日还剩 ${rem} 个时段`,
        );
      },
      (e: Error) => {
        setBusyAt('');
        toast(e.message, 'err');
      },
    );
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTabDir(next === 'meds' ? 'is-fwd' : 'is-back');
    setTab(next);
  };

  const medList = meds ?? [];
  const fixedMeds = medList.filter((m) => !m.as_needed);
  const neededMeds = medList.filter((m) => m.as_needed);
  const hasAlerts = !!today && (today.missed_streak >= 2 || today.refills.length > 0);

  return (
    <>
      <div className="r-scroll md-scroll is-home">
        {/* ① 问候标题 + 右侧圆形头像家人切换 */}
        <div className="md-t-top">
          <div className="md-t-greet">
            <small>
              {viewing ? `${viewing.name} · ` : `${greetingOf(now)} · `}
              {today ? dayText(today.date) : '今天'}
            </small>
            <h1>
              {weekdayName}
              <i className="md-t-dot" aria-hidden="true" />
            </h1>
          </div>
          {people && <Who people={people} current={id} />}
        </div>

        {/* ② 7 天圆形日历条（今日翡翠绿玻璃 + 进度弧） */}
        <div className="md-t-week md-a-in" style={{ '--i': 0 } as CSSProperties}>
          {weekStrip.map((d) => (
            <div key={d.key} className={`md-t-day${d.isToday ? ' is-today' : ''}`}>
              <span>{d.label}</span>
              <b aria-current={d.isToday ? 'date' : undefined}>
                {d.num}
                {d.isToday && pct > 0 && (
                  <svg className="md-t-day-arc" viewBox="0 0 40 40" aria-hidden="true">
                    <circle
                      cx="20"
                      cy="20"
                      r="18"
                      fill="none"
                      stroke="#22B567"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 18}
                      strokeDashoffset={2 * Math.PI * 18 * (1 - pct / 100)}
                      transform="rotate(-90 20 20)"
                    />
                  </svg>
                )}
              </b>
            </div>
          ))}
        </div>

        {viewing && (
          <p className="md-for md-a-in" style={{ '--i': 0 } as CSSProperties}>
            <Shield size={15} strokeWidth={2.2} aria-hidden="true" />
            <span>
              正在查看{viewing.name}的用药 · {viewing.kind === 'authorized' ? '老人档案已授权' : '同户家人'}
            </span>
          </p>
        )}

        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              setFresh(undefined);
              reloadToday();
              reloadMeds();
            }}
          />
        ) : !today || !meds ? (
          <>
            <div className="md-t-ring-card">
              <Sk w={64} h={64} r={999} />
              <div style={{ flex: 1, display: 'grid', gap: 8 }}>
                <Sk w={110} h={18} r={6} />
                <Sk w="78%" h={13} r={5} />
              </div>
              <Sk w={46} h={42} r={12} />
            </div>
            <ListSkeleton />
          </>
        ) : (
          <>
            {/* ③ 环形进度 + 连续打卡白卡 */}
            <section className="md-t-ring-card md-a-in" style={{ '--i': 1 } as CSSProperties}>
              <div className="md-t-ring" role="img" aria-label={`已完成 ${doneCount} / ${totalCount}`}>
                <svg viewBox="0 0 64 64" aria-hidden="true">
                  <circle cx="32" cy="32" r={ringR} fill="none" stroke="#F0F1F4" strokeWidth="6" />
                  <circle
                    cx="32"
                    cy="32"
                    r={ringR}
                    fill="none"
                    stroke={pct === 100 ? '#22B567' : '#EA580C'}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90 32 32)"
                    className="md-t-ring-bar"
                  />
                </svg>
                <b>{totalCount > 0 ? `${doneCount}/${totalCount}` : medList.length}</b>
              </div>
              <div className="md-t-ring-tx">
                <h2>
                  {totalCount === 0
                    ? '今日无定时药'
                    : leftSlots === 0
                      ? '今日已全部完成'
                      : `已服 ${doneCount} / ${totalCount} 次`}
                </h2>
                <p>
                  {totalCount === 0
                    ? '可在下方拍药盒或手动添加'
                    : nextSlot
                      ? `下一次 ${nextSlot.at} · ${untilText(nextSlot.at, now)}`
                      : leftSlots === 0
                        ? '坚持按时服药，状态很稳！'
                        : `还有 ${leftSlots} 个时段待确认`}
                </p>
              </div>
              <div className="md-t-streak">
                <b>{slots.length}</b>
                <small>今日时段</small>
              </div>
            </section>

            {/* 滑动双胶囊 */}
            <div className="md-a-in" style={{ '--i': 2 } as CSSProperties}>
              <BillsSlidingSeg<Tab>
                ariaLabel="用药视图切换"
                value={tab}
                onChange={switchTab}
                options={[
                  { value: 'today', label: slots.length ? `今日安排 ${slots.length}` : '今日安排' },
                  { value: 'meds', label: medList.length ? `在吃的药 ${medList.length}` : '在吃的药' },
                ]}
              />
            </div>

            {/* Tab 内容 */}
            <div key={tab} className={`md-a-pane ${tabDir}`}>
              {tab === 'today' ? (
                <>
                  {hasAlerts && (
                    <div className="md-a-alerts">
                      {today.missed_streak >= 2 && (
                        <div className="md-a-alert is-miss" role="alert">
                          <span className="md-a-alert-ic is-red" aria-hidden="true">
                            <AlertTriangle size={18} strokeWidth={2.2} />
                          </span>
                          <div className="md-a-alert-tx">
                            <b>
                              {viewing ? viewing.name : '您'}最近连着 {today.missed_streak} 次未记录服药
                            </b>
                            <p>
                              {viewing
                                ? '方便的话打个电话问问，也可能是吃了忘了记。'
                                : '吃过了的话，在下面点「其实吃了」补记上。'}
                            </p>
                          </div>
                        </div>
                      )}
                      {today.refills.map((r) => (
                        <Link key={r.medication_id} to={`${BASE}/med/${r.medication_id}${qs}`} className="md-a-alert">
                          <span className="md-a-alert-ic is-amber" aria-hidden="true">
                            <Package size={18} strokeWidth={2.2} />
                          </span>
                          <div className="md-a-alert-tx">
                            <b>{r.name}快吃完了</b>
                            <p>
                              {r.days_left > 0
                                ? `大约还能吃 ${r.days_left} 天，记得去续药`
                                : '估计已经吃完了，记得去续药'}
                            </p>
                          </div>
                          <ChevronRight size={17} className="md-a-chev" aria-hidden="true" />
                        </Link>
                      ))}
                    </div>
                  )}

                  {slots.length === 0 ? (
                    <div className="md-a-empty">
                      <Emoji e="💊" size={30} tile={52} color="#f5f5f7" />
                      <b>今天没有要定时吃的药</b>
                      <p>点下方「拍药盒加药」，管家帮您认药名和吃法</p>
                    </div>
                  ) : (
                    <ol className="md-t-timeline">
                      {slots.map((s, i) => {
                        const taken = s.state === 'taken';
                        const missed = s.state === 'missed';
                        const isNext = i === nextIdx && s.state === 'pending';
                        const note = slotNote(s);
                        const names = s.items.map((x) => x.name).join('、');
                        const detail = s.items
                          .map((x) => `${doseText(x.dose, x.dose_unit)}${x.timing ? `·${TIMINGS[x.timing]}` : ''}`)
                          .join('，');
                        const vis = slotVisual(s.at, taken, missed);
                        const SlotIcon =
                          s.state === 'called' && !taken
                            ? PhoneCall
                            : s.state === 'reminded' && !taken
                              ? BellRing
                              : vis.Icon;
                        const firstMedId = s.items[0]?.medication_id;
                        const isBurst = burstAt === s.at;
                        return (
                          <li
                            key={s.at}
                            className={`md-t-slot md-a-in${taken ? ' is-taken' : ''}${isNext ? ' is-next' : ''}${missed ? ' is-missed' : ''}`}
                            style={{ '--i': i } as CSSProperties}
                          >
                            <div className="md-t-axis">
                              <div className="md-t-time">
                                <b>{s.at}</b>
                                <small>{periodOf(s.at)}</small>
                              </div>
                              <div className="md-t-rail" aria-hidden="true">
                                <span className="md-t-node" />
                                {i < slots.length - 1 && <span className="md-t-line" />}
                              </div>
                            </div>
                            <div className="md-t-card">
                              <span
                                className="md-t-ic"
                                style={{ background: vis.bg, color: vis.fg }}
                                aria-hidden="true"
                              >
                                <SlotIcon size={20} strokeWidth={taken ? 2.6 : 2} />
                              </span>
                              <div className="md-t-info">
                                {firstMedId ? (
                                  <Link to={`${BASE}/med/${firstMedId}${qs}`} className="md-t-name">
                                    {names}
                                  </Link>
                                ) : (
                                  <b className="md-t-name">{names}</b>
                                )}
                                <span className="md-t-sub">
                                  <span className="md-t-sub-txt">
                                    {taken && note ? `${detail} · ${note}` : detail}
                                  </span>
                                  {isNext && <em className="md-t-pill-next">下一次</em>}
                                  {missed && <em className="md-t-pill-miss">{STATE[s.state]}</em>}
                                  {(s.state === 'reminded' || s.state === 'called') && !isNext && (
                                    <em className="md-t-pill-next">{STATE[s.state]}</em>
                                  )}
                                </span>
                              </div>
                              <div className="md-t-act">
                                <button
                                  type="button"
                                  className={`md-t-check${taken ? ' is-done' : ''}${missed ? ' is-late' : ''}`}
                                  aria-label={taken ? `${s.at} 已服药` : `标记 ${s.at} 已服药`}
                                  aria-pressed={taken}
                                  disabled={taken || busyAt === s.at}
                                  onClick={() => mark(s.at)}
                                >
                                  {taken && <Check size={17} strokeWidth={3} />}
                                </button>
                                {isBurst && (
                                  <span className="md-t-burst" aria-hidden="true">
                                    {CONFETTI_COLORS.map((c, ci) => (
                                      <i
                                        key={c}
                                        style={
                                          {
                                            background: c,
                                            '--ang': `${ci * 60 + 18}deg`,
                                          } as CSSProperties
                                        }
                                      />
                                    ))}
                                  </span>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}

                  <ul className="md-a-card">
                    <li className="md-a-item">
                      <Link to={`${BASE}/voice${qs}`} className="md-a-row">
                        <span className="md-a-av is-pending" aria-hidden="true">
                          <PhoneCall size={18} strokeWidth={2} />
                        </span>
                        <div className="md-a-meta">
                          <span className="md-a-title-line">
                            <b>电话提醒</b>
                          </span>
                          <span className="md-a-desc">设置电话称呼 · 测试环境只记录不拨号</span>
                        </div>
                        <ChevronRight size={17} className="md-a-chev" aria-hidden="true" />
                      </Link>
                    </li>
                  </ul>
                </>
              ) : medList.length === 0 ? (
                <div className="md-a-empty">
                  <Emoji e="💊" size={30} tile={52} color="#f5f5f7" />
                  <b>还没加药</b>
                  <p>拍一下药盒，管家帮您认药名和吃法，到点提醒您。</p>
                </div>
              ) : (
                <>
                  {fixedMeds.length > 0 && (
                    <section className="md-a-group" aria-label="定时用药">
                      {neededMeds.length > 0 && (
                        <div className="md-a-group-head">
                          <h3>定时提醒</h3>
                          <span>{fixedMeds.length} 种</span>
                        </div>
                      )}
                      <ul className="md-a-card">
                        {fixedMeds.map((m, i) => (
                          <MedRow key={m.id} m={m} qs={qs} i={i} />
                        ))}
                      </ul>
                    </section>
                  )}
                  {neededMeds.length > 0 && (
                    <section className="md-a-group" aria-label="必要时吃">
                      <div className="md-a-group-head">
                        <h3>必要时吃 · 不定时提醒</h3>
                        <span>{neededMeds.length} 种</span>
                      </div>
                      <ul className="md-a-card">
                        {neededMeds.map((m, i) => (
                          <MedRow key={m.id} m={m} qs={qs} i={i} />
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>

      {celebrate && (
        <div className="md-t-toast" role="status">
          <span className="md-t-toast-ic" aria-hidden="true">
            <Check size={18} strokeWidth={2.5} />
          </span>
          <div className="md-t-toast-tx">
            <b>已记录服药</b>
            <small>{celebrate}</small>
          </div>
          <button type="button" className="md-t-toast-btn" onClick={() => setCelebrate(null)}>
            太棒了
          </button>
        </div>
      )}

      {!error && (
        <div className="md-a-dock">
          <button type="button" className="md-a-dock-ghost" onClick={() => navigate(`${BASE}/add${qs}`)}>
            <PencilLine size={18} strokeWidth={2} />
            手动填
          </button>
          <button type="button" className="md-a-dock-primary" onClick={() => navigate(`${BASE}/scan${qs}`)}>
            <Camera size={18} strokeWidth={2} />
            拍药盒加药
          </button>
        </div>
      )}
    </>
  );
}

/** 用药首页：1:1 对齐生活缴费纯白苹果风 */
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
      label: '刷新今日安排',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        setRefreshTick((n) => n + 1);
        toast('正在刷新');
      },
    },
  ];

  return (
    <div className="r-page bl-page md-page">
      <BillsHeader title="用药提醒" right={ready ? <BillsGlassMenu items={menuItems} /> : undefined} />
      {ready ? (
        <Board key={id ?? 'me'} id={id} qs={qs} viewing={viewing} people={people} refreshTick={refreshTick} />
      ) : (
        <div className="r-scroll md-scroll">
          {people && <Who people={people} current={id} />}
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
