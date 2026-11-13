import {
  AlarmClock,
  BellRing,
  Camera,
  Check,
  ChevronRight,
  PackageOpen,
  PencilLine,
  PhoneCall,
  ShieldCheck,
  Tablets,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import {
  agree,
  type Consent,
  type DoseStatus,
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
    <div className="r-card md-agree md-in" style={stagger(0)}>
      <span className="md-agree-ic">
        <ShieldCheck size={26} strokeWidth={1.8} />
      </span>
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

/** 「看谁的」还没读回来：和切换条同样的浅色底条、两个人（头像加名字） */
function WhoSkeleton() {
  return (
    <Skeleton className="md-who">
      {[28, 42].map((w) => (
        <span key={w} style={{ display: 'flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px 0 6px' }}>
          <Sk w={24} h={24} />
          <Sk w={w} h={14} r={5} />
        </span>
      ))}
    </Skeleton>
  );
}

/** 在看谁的用药：自己、同户成员、我是授权家属的老人。别人还没同意的点了说明要本人同意。 */
function Who({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  const toast = useToast();
  if (people.length < 2) return null;
  return (
    <div className="md-who" role="tablist">
      {people.map((p) => {
        const on = p.me ? current === undefined : current === p.id;
        return (
          <button
            key={p.id}
            role="tab"
            aria-selected={on}
            className={on ? 'on' : p.agreed ? '' : 'off'}
            onClick={() => {
              if (!p.agreed && !p.me) {
                toast(`${p.name}还没同意使用用药提醒，要本人在自己手机上打开点一次同意`, 'err');
                return;
              }
              navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true });
            }}
          >
            <i className="md-av" style={{ background: hueOf(p.name) }}>
              {initial(p.name)}
            </i>
            {p.me ? '我' : p.name}
          </button>
        );
      })}
    </div>
  );
}

/** 一个时间到哪一步了（A4-36）：用居民的说法，不用「已外呼」「漏服」 */
const STATE: Record<SlotState, string> = {
  pending: '待吃',
  reminded: '已提醒',
  called: '打过电话',
  taken: '已吃',
  missed: '没吃',
};
const METHOD: Record<string, string> = { button: '自己点的', phone: '电话里按了 1', family: '家人帮着记的' };

function nowHm() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

const minutes = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};

/** 离下一次还有多久：「还有 2 小时 40 分」「还有 25 分钟」 */
function untilText(at: string, now: string) {
  const d = minutes(at) - minutes(now);
  if (d <= 0) return '到点了';
  const h = Math.floor(d / 60);
  const m = d % 60;
  return h ? `还有 ${h} 小时${m ? ` ${m} 分` : ''}` : `还有 ${m} 分钟`;
}

const RING = 2 * Math.PI * 34;

/** 顶上的蓝卡：今天吃了几次（圆环），下一次几点、吃哪几样、还有多久 */
function Hero({ today, whose }: { today: Today; whose: string }) {
  const all = today.slots.flatMap((s) => s.items);
  const done = all.filter((i) => i.status === 'taken').length;
  const now = nowHm();
  const next = today.slots.find((s) => s.at >= now && s.state !== 'taken');
  const left = today.slots.filter((s) => s.state !== 'taken').length;
  const ratio = all.length ? done / all.length : 0;
  return (
    <section className="md-hero md-in" style={stagger(0)}>
      <div className="md-ring" role="img" aria-label={`已吃 ${done} 次，共 ${all.length} 次`}>
        <svg viewBox="0 0 80 80" aria-hidden>
          <circle cx="40" cy="40" r="34" className="md-ring-bg" />
          <circle
            cx="40"
            cy="40"
            r="34"
            className="md-ring-fg"
            strokeDasharray={RING}
            style={{ '--off': RING * (1 - ratio), '--full': RING } as CSSProperties}
          />
        </svg>
        <span>
          <b>{done}</b>
          <small>/ {all.length}</small>
        </span>
      </div>
      <div className="md-hero-tx">
        <small>
          {whose}今天 · {dayText(today.date)}
        </small>
        {all.length === 0 ? (
          <h2>今天没有要定时吃的药</h2>
        ) : next ? (
          <>
            <h2>
              下一次 <em>{next.at}</em>
            </h2>
            <p>{next.items.map((x) => x.name).join('、')}</p>
            <span className="md-hero-tag">
              <AlarmClock size={14} strokeWidth={2.2} />
              {untilText(next.at, now)}
            </span>
          </>
        ) : left === 0 ? (
          <>
            <h2>今天的药都吃了</h2>
            <p>按时吃药，身体棒棒的</p>
          </>
        ) : (
          <>
            <h2>今天有 {left} 次没记上</h2>
            <p>吃过了的，在下面点一下补记上</p>
          </>
        )}
      </div>
    </section>
  );
}

/** 一个时间下面的一行小字：打了几次电话、谁记的 */
function slotNote(s: Today['slots'][number]) {
  if (s.state === 'taken') return METHOD[s.method] ? `${s.taken_at?.slice(11, 16) ?? ''} ${METHOD[s.method]}` : '';
  if (s.state === 'called') return `发了消息，打了 ${s.calls} 次电话，还没记`;
  if (s.state === 'reminded') return '发了提醒消息，还没记';
  if (s.state === 'missed') return s.calls ? `打了 ${s.calls} 次电话也没记上` : '到点后一直没记';
  return '';
}

/** 今天的安排：竖着的时间线，吃了打勾、没吃标红、下一次蓝圈在呼吸；到点了没记的能点「已经吃了」（A4-37） */
function Timeline({ today, id, onTaken }: { today: Today; id?: number; onTaken: (t: Today) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const now = nowHm();
  const next = today.slots.findIndex((s) => s.at >= now && s.state !== 'taken');
  if (today.slots.length === 0) return null;
  const mark = (at: string) => {
    setBusy(at);
    take(at, id).then(
      (r) => {
        setBusy('');
        toast(id ? '帮着记上了，会告诉本人' : '记上了，按时吃药真棒');
        onTaken(r.today);
      },
      (e: Error) => {
        setBusy('');
        toast(e.message, 'err');
      },
    );
  };
  return (
    <>
      <div className="md-sec md-in" style={stagger(1)}>
        <h3>今天的安排</h3>
        <span>{today.slots.length} 个时间</span>
      </div>
      <ol className="md-tl">
        {today.slots.map((s, i) => {
          const st: DoseStatus = s.state === 'taken' ? 'taken' : s.state === 'missed' ? 'missed' : 'pending';
          const cls = i === next && s.state === 'pending' ? 'next' : st;
          const due = s.at <= now;
          const note = slotNote(s);
          return (
            <li key={s.at} className={`md-tl-i ${cls} md-in`} style={stagger(i + 2)}>
              <span className="md-tl-node" aria-hidden>
                {st === 'taken' ? (
                  <Check size={14} strokeWidth={3} />
                ) : st === 'missed' ? (
                  <X size={14} strokeWidth={3} />
                ) : null}
              </span>
              <div className="md-tl-card">
                <div className="md-tl-h">
                  <b>{s.at}</b>
                  <span className={`md-st ${cls} ${s.state}`}>
                    {s.state === 'called' && <PhoneCall size={12} strokeWidth={2.4} />}
                    {s.state === 'reminded' && <BellRing size={12} strokeWidth={2.4} />}
                    {cls === 'next' ? '下一次' : STATE[s.state]}
                  </span>
                </div>
                {s.items.map((x) => (
                  <div key={x.medication_id} className="md-tl-m">
                    <i className="md-dot-h" style={{ background: hueOf(x.name) }} />
                    <b>{x.name}</b>
                    <small>
                      {doseText(x.dose, x.dose_unit)}
                      {x.timing ? ` · ${TIMINGS[x.timing]}` : ''}
                    </small>
                  </div>
                ))}
                {(note || (due && s.state !== 'taken')) && (
                  <div className="md-tl-f">
                    {note && <small className="md-tl-note">{note}</small>}
                    {due && s.state !== 'taken' && (
                      <button
                        type="button"
                        className={`md-take${s.state === 'missed' ? ' late' : ''}`}
                        disabled={busy === s.at}
                        onClick={() => mark(s.at)}
                      >
                        <Check size={16} strokeWidth={2.6} />
                        {busy === s.at ? '在记…' : s.state === 'missed' ? '其实吃了' : '已经吃了'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** 顶上的提示：连着没吃（家属看老人时最要紧，A4-38）、快吃完要续的药（A5-38） */
function Alerts({ today, qs, viewing }: { today: Today; qs: string; viewing?: Person }) {
  if (today.missed_streak < 2 && today.refills.length === 0) return null;
  return (
    <div className="md-alerts">
      {today.missed_streak >= 2 && (
        <div className="md-alert miss md-in" role="alert" style={stagger(1)}>
          <span className="md-alert-ic">
            <TriangleAlert size={20} strokeWidth={2} />
          </span>
          <div>
            <b>
              {viewing ? viewing.name : '您'}最近连着 {today.missed_streak} 次没吃药
            </b>
            <p>
              {viewing
                ? '方便的话打个电话问问，也可能是吃了忘了记。'
                : '已经告诉您的家人了。吃过了的话，在下面点「其实吃了」补记上。'}
            </p>
          </div>
        </div>
      )}
      {today.refills.map((r, i) => (
        <Link
          key={r.medication_id}
          to={`${BASE}/med/${r.medication_id}${qs}`}
          className="md-alert refill md-in"
          style={stagger(i + 2)}
        >
          <span className="md-alert-ic">
            <PackageOpen size={20} strokeWidth={2} />
          </span>
          <div>
            <b>{r.name}快吃完了</b>
            <p>{r.days_left > 0 ? `大约还能吃 ${r.days_left} 天，记得去续药` : '估计已经吃完了，记得去续药'}</p>
          </div>
          <ChevronRight size={18} className="md-chev" />
        </Link>
      ))}
    </div>
  );
}

export function medLine(m: Med) {
  if (m.as_needed) return `${doseText(m.dose, m.dose_unit)} · 必要时吃`;
  return `${doseText(m.dose, m.dose_unit)} · 每天 ${m.times_per_day} 次 · ${m.times.join('、')}`;
}

/** 有疗程的药吃到第几天：开始到结束一共几天、今天是第几天 */
export function courseOf(m: Med) {
  if (!m.end_date) return null;
  const day = (d: string) => Date.parse(`${d}T00:00:00+08:00`) / 86_400_000;
  const today = day(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  const total = day(m.end_date) - day(m.start_date) + 1;
  const left = Math.max(0, day(m.end_date) - today + 1);
  return { total, left, ratio: Math.min(1, Math.max(0, (total - left) / total)) };
}

function MedCard({ m, qs, i }: { m: Med; qs: string; i: number }) {
  const course = courseOf(m);
  return (
    <Link to={`${BASE}/med/${m.id}${qs}`} className="md-mc md-in" style={stagger(i)}>
      <MedIcon name={m.name} unit={m.dose_unit} route={m.route} size={44} />
      <span className="md-mc-tx">
        <b>{m.name}</b>
        <small>{medLine(m)}</small>
        {m.note && <small className="md-mc-note">{m.note}</small>}
        {course && (
          <span className="md-course">
            <span className="md-course-bar">
              <i style={{ '--w': course.ratio, '--hue': hueOf(m.name) } as CSSProperties} />
            </span>
            <small>
              {course.left > 0 ? `还剩 ${course.left} 天 · 吃到 ${dayText(m.end_date ?? '')}` : '今天是最后一天'}
            </small>
          </span>
        )}
      </span>
      <ChevronRight size={18} className="md-chev" />
    </Link>
  );
}

function MedList({ meds, qs, whose, from }: { meds: Med[]; qs: string; whose: string; from: number }) {
  const fixed = meds.filter((m) => !m.as_needed);
  const needed = meds.filter((m) => m.as_needed);
  return (
    <>
      <div className="md-sec md-in" style={stagger(from)}>
        <h3>{whose}在吃的药</h3>
        <span>{meds.length} 种</span>
      </div>
      {meds.length === 0 ? (
        <div className="md-blank md-in" style={stagger(from + 1)}>
          <span className="md-blank-ic">
            <Tablets size={30} strokeWidth={1.8} />
          </span>
          <b>还没加药</b>
          <p>拍一下药盒，管家帮您认药名和吃法，到点提醒您。</p>
        </div>
      ) : (
        <div className="md-mcs">
          {fixed.map((m, i) => (
            <MedCard key={m.id} m={m} qs={qs} i={from + 1 + i} />
          ))}
          {needed.length > 0 && (
            <p className="md-sub-h md-in" style={stagger(from + 1 + fixed.length)}>
              必要时吃 · 不定时提醒
            </p>
          )}
          {needed.map((m, i) => (
            <MedCard key={m.id} m={m} qs={qs} i={from + 2 + fixed.length + i} />
          ))}
        </div>
      )}
    </>
  );
}

/**
 * 今天的药还没回来：顶上蓝卡（进度圈、今天几号、下一次几点、吃什么药、还有多久）+「今天的安排」时间线（节点圈、时间 + 状态、药名一行）。
 * 还没读到同意状态时也先画这个：大多数人已经同意过，接下来就是这一屏。
 */
function TodaySkeleton() {
  return (
    <Skeleton>
      <section className="md-hero md-sk-hero">
        <Sk w={92} h={92} r="50%" />
        <div className="md-hero-tx" style={{ flex: 1 }}>
          <Sk w={96} h={13} r={5} style={{ margin: '2px 0' }} />
          <Sk w={150} h={24} r={7} style={{ margin: '2px 0' }} />
          <Sk w={110} h={14} r={5} style={{ margin: '3px 0' }} />
          <Sk w={98} h={26} r={12} style={{ marginTop: 4 }} />
        </div>
      </section>
      <div className="md-sec">
        <h3>今天的安排</h3>
        <Sk w={64} h={15} r={5} />
      </div>
      <ol className="md-tl">
        {[
          ['46%', 1],
          ['36%', 2],
          ['52%', 1],
        ].map(([w, n], k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
          <li key={k} className="md-tl-i">
            <Sk w={24} h={24} r="50%" style={{ marginTop: 14 }} />
            <div className="md-tl-card">
              <div className="md-tl-h">
                <Sk w={58} h={19} r={6} style={{ margin: '3px 0' }} />
                <Sk w={52} h={24} r={11} />
              </div>
              {Array.from({ length: Number(n) }, (_, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
                <div key={j} className="md-tl-m">
                  <Sk w={10} h={10} r={4} />
                  <Sk w={j ? '30%' : w} h={17} r={6} style={{ margin: '3px 0' }} />
                  <Sk w={84} h={13} r={5} style={{ gridColumn: 2, margin: '3px 0' }} />
                </div>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </Skeleton>
  );
}

/** 今天的药和在吃的药，带底部加药按钮。只在能看的时候挂上（看家人的，或自己同意过），没同意不发请求。 */
function Board({ id, qs, viewing, top }: { id?: number; qs: string; viewing?: Person; top: ReactNode }) {
  const navigate = useNavigate();
  const [loaded, reloadToday, todayErr] = useLoad(() => getToday(id), [id]);
  const [fresh, setFresh] = useState<Today>();
  const today = fresh ?? loaded;
  const [meds, reloadMeds, medsErr] = useLoad(() => getMeds(id), [id]);
  const error = todayErr || medsErr;
  const whose = viewing ? viewing.name : '我';
  return (
    <>
      <div className="r-scroll md-scroll">
        {top}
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
          <TodaySkeleton />
        ) : (
          <>
            {viewing && (
              <p className="md-for md-in" style={stagger(0)}>
                <ShieldCheck size={16} strokeWidth={2} />
                <span>
                  您在看{viewing.name}的用药（{viewing.kind === 'authorized' ? '老人档案里有家属授权' : '同户家人'}
                  ）。帮着加药、改提醒时间，{viewing.name}那边也能看到。
                </span>
              </p>
            )}
            <Hero today={today} whose={viewing ? `${viewing.name} · ` : ''} />
            <Alerts today={today} qs={qs} viewing={viewing} />
            <Timeline today={today} id={id} onTaken={setFresh} />
            <MedList meds={meds} qs={qs} whose={whose} from={today.slots.length + 2} />
            <Link to={`${BASE}/voice${qs}`} className="md-voice-entry md-in" style={stagger(today.slots.length + 4)}>
              <span className="md-alert-ic">
                <PhoneCall size={20} strokeWidth={2} />
              </span>
              <span className="md-mc-tx">
                <b>电话提醒</b>
                <small>到点 30 分钟没记，会打电话提醒{viewing ? viewing.name : '您'}，设一下怎么称呼</small>
              </span>
              <ChevronRight size={18} className="md-chev" />
            </Link>
          </>
        )}
      </div>
      {!error && (
        <div className="md-dock">
          <button className="md-dock-2" onClick={() => navigate(`${BASE}/add${qs}`)}>
            <PencilLine size={20} strokeWidth={2} />
            手动填
          </button>
          <button className="md-dock-1" onClick={() => navigate(`${BASE}/scan${qs}`)}>
            <Camera size={20} strokeWidth={2} />
            拍药盒加药
          </button>
        </div>
      )}
    </>
  );
}

/** 用药首页（原型 A1-52「用药首页」）：今天的药、在吃的药；看家人的用药在顶上切换。自己没同意过先同意。 */
export default function Home() {
  const { id, qs } = usePatient();
  const [consent, reloadConsent, consentErr] = useLoad(getConsent, []);
  const [people] = useLoad(getPeople, []);
  const viewing = id === undefined ? undefined : people?.find((p) => p.id === id);
  const top = people ? <Who people={people} current={id} /> : <WhoSkeleton />;
  const ready = id !== undefined || consent?.agreed;
  return (
    <div className="r-page md-page">
      <NavBar
        title="用药提醒"
        right={
          <Link to={`${BASE}/family${qs}`} className="md-icon" aria-label="谁能看">
            <Users size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      {ready ? (
        <Board key={id ?? 'me'} id={id} qs={qs} viewing={viewing} top={top} />
      ) : (
        <div className="r-scroll">
          {top}
          {consentErr ? (
            <ErrorState message={consentErr} onRetry={reloadConsent} />
          ) : consent ? (
            <Agree consent={consent} onAgreed={reloadConsent} />
          ) : (
            <TodaySkeleton />
          )}
        </div>
      )}
    </div>
  );
}
