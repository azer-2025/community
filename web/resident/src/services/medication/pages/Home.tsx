import {
  AlertTriangle,
  BellRing,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Package,
  PencilLine,
  PhoneCall,
  RefreshCw,
  Shield,
  Sparkles,
  Stethoscope,
  Users,
} from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, FamilyGlassPicker, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { askButler, sendToHealthAsk } from '../../../lib/link-bus';
import {
  type BillBarSegment,
  BillsGlassMenu,
  BillsHeader,
  type BillsMenuItem,
  BillsProportionBar,
  BillsSlidingSeg,
} from '../../bills/BillsUi';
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
import { hueOf, initial, MedIcon, stagger } from '../look';
import { usePatient } from '../patient';

export const BASE = '/s/medication';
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

/** 家人切换器：复用共享 Apple 液态玻璃叠放粉彩头像弹窗 */
function Who({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  const toast = useToast();
  const items = people.map((p) => ({
    id: p.id,
    name: p.name,
    label: p.me ? '我' : p.name,
    subtitle: p.me ? '本人用药' : p.agreed ? '已授权查看' : '需本人先点同意',
    active: p.me ? current === undefined : current === p.id,
    muted: !p.agreed && !p.me,
  }));
  return (
    <div style={{ display: 'flex', justifyContent: 'center' }}>
      <FamilyGlassPicker
        items={items}
        onSelect={(pid) => {
          const p = people.find((x) => x.id === pid);
          if (!p) return;
          if (!p.agreed && !p.me) {
            toast(`${p.name}还没同意使用用药提醒，要本人在自己手机上打开点一次同意`, 'err');
            return;
          }
          navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true });
        }}
      />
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

  const segments = useMemo<BillBarSegment[]>(() => {
    if (slots.length === 0) return [];
    const taken = slots.filter((s) => s.state === 'taken').length;
    const missed = slots.filter((s) => s.state === 'missed').length;
    const pending = slots.length - taken - missed;
    const out: BillBarSegment[] = [];
    if (taken > 0) out.push({ key: 'taken', label: '已服', pct: (taken / slots.length) * 100, color: '#34D399' });
    if (pending > 0) out.push({ key: 'pending', label: '待吃', pct: (pending / slots.length) * 100, color: '#FB923C' });
    if (missed > 0) out.push({ key: 'missed', label: '未记录', pct: (missed / slots.length) * 100, color: '#F43F5E' });
    return out;
  }, [slots]);

  const mark = (at: string) => {
    setBusyAt(at);
    take(at, id).then(
      (r) => {
        setBusyAt('');
        setFresh(r.today);
        toast(id ? '帮着记上了，会告诉本人' : '记上了，按时吃药真棒');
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
        {people && <Who people={people} current={id} />}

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
            <div className="md-a-hero">
              <Sk w={96} h={14} r={5} />
              <Sk w={128} h={42} r={10} style={{ marginTop: 4 }} />
              <Sk w={160} h={14} r={5} style={{ marginTop: 6 }} />
            </div>
            <ListSkeleton />
          </>
        ) : (
          <>
            {/* 居中纯白大数字概览 */}
            <section className="md-a-hero md-a-in" style={{ '--i': 0 } as CSSProperties}>
              <div className="md-a-eyebrow">
                {viewing && <span className="md-a-eyebrow-pill">{viewing.name}</span>}
                <span>今天 · {dayText(today.date)}</span>
              </div>
              <div className="md-a-num">
                <b>{totalCount > 0 ? doneCount : medList.length}</b>
                <span>{totalCount > 0 ? `/ ${totalCount} 次` : '种药'}</span>
              </div>
              <p className="md-a-sub">
                {totalCount === 0
                  ? '今天没有要定时吃的药'
                  : nextSlot
                    ? `下一次 ${nextSlot.at} · ${untilText(nextSlot.at, now)}`
                    : leftSlots === 0
                      ? '今天的药都吃完了'
                      : `今天有 ${leftSlots} 次没记上`}
              </p>
            </section>

            {/* 彩色状态比例条 */}
            <div className="md-a-in" style={{ '--i': 1 } as CSSProperties}>
              <BillsProportionBar
                title="今日进度"
                valueText={slots.length ? `${slots.length} 个时段` : '0 个时段'}
                segments={segments}
                emptyText="暂无定时服药安排"
              />
            </div>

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
                    <ul className="md-a-card">
                      {slots.map((s, i) => {
                        const taken = s.state === 'taken';
                        const missed = s.state === 'missed';
                        const isNext = i === nextIdx && s.state === 'pending';
                        const due = s.at <= now;
                        const note = slotNote(s);
                        const names = s.items.map((x) => x.name).join('、');
                        const detail = s.items
                          .map((x) => `${doseText(x.dose, x.dose_unit)}${x.timing ? `·${TIMINGS[x.timing]}` : ''}`)
                          .join('，');
                        const avCls = taken
                          ? 'is-taken'
                          : missed
                            ? 'is-missed'
                            : isNext || s.state === 'reminded' || s.state === 'called'
                              ? 'is-next'
                              : 'is-pending';
                        const Icon = taken
                          ? Check
                          : missed
                            ? AlertTriangle
                            : s.state === 'called'
                              ? PhoneCall
                              : s.state === 'reminded' || isNext
                                ? BellRing
                                : Clock;
                        return (
                          <li key={s.at} className="md-a-item md-a-in" style={{ '--i': i } as CSSProperties}>
                            <div className={`md-a-row${taken ? ' is-taken' : ''}${isNext ? ' is-next' : ''}`}>
                              <span className={`md-a-av ${avCls}`} aria-hidden="true">
                                <Icon size={19} strokeWidth={taken ? 2.6 : 2} />
                              </span>
                              <div className="md-a-meta">
                                <span className="md-a-title-line">
                                  <b>{names}</b>
                                  {(isNext || missed || s.state === 'reminded' || s.state === 'called') && (
                                    <span className={`md-a-tag${missed ? ' is-missed' : ' is-next'}`}>
                                      {isNext ? '下一次' : STATE[s.state]}
                                    </span>
                                  )}
                                </span>
                                <span className="md-a-desc">{due || taken ? `${s.at} · ${detail}` : detail}</span>
                                {note && <span className="md-a-note">{note}</span>}
                              </div>
                              <div className="md-a-right">
                                {taken ? (
                                  <span className="md-a-done-pill">
                                    <Check size={13} strokeWidth={2.8} />
                                    已吃
                                  </span>
                                ) : due ? (
                                  <button
                                    type="button"
                                    className={`md-a-take${missed ? ' is-late' : ''}`}
                                    disabled={busyAt === s.at}
                                    onClick={() => mark(s.at)}
                                  >
                                    {busyAt === s.at ? '记录中' : missed ? '其实吃了' : '已吃'}
                                  </button>
                                ) : (
                                  <span className="md-a-time">{s.at}</span>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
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
