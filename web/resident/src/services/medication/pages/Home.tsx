import { Camera, ChevronRight, PencilLine, ShieldCheck, Users } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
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
  TIMINGS,
  type Today,
} from '../api';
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
    <div className="r-card md-agree">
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
            {p.me ? '我' : p.name}
          </button>
        );
      })}
    </div>
  );
}

const STATUS: Record<DoseStatus, { tone: 'green' | 'red' | 'gray'; text: string }> = {
  taken: { tone: 'green', text: '已吃' },
  missed: { tone: 'red', text: '没吃' },
  pending: { tone: 'gray', text: '待吃' },
};

function nowHm() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function TodayCard({ today }: { today: Today }) {
  const all = today.slots.flatMap((s) => s.items);
  const done = all.filter((i) => i.status === 'taken').length;
  const now = nowHm();
  const next = today.slots.findIndex((s) => s.at >= now && s.items.some((i) => i.status === 'pending'));
  return (
    <div className="r-card md-today">
      <div className="md-today-h">
        <h2>今天 {dayText(today.date)}</h2>
        {all.length > 0 && (
          <span>
            已吃 {done} / {all.length} 次
          </span>
        )}
      </div>
      {all.length > 0 && (
        <div className="md-prog">
          <i style={{ width: `${(done / all.length) * 100}%` }} />
        </div>
      )}
      {today.slots.length === 0 && <p className="md-sub">今天没有要定时吃的药。</p>}
      {today.slots.map((s, i) => {
        const st = s.items.every((x) => x.status === 'taken')
          ? STATUS.taken
          : s.items.some((x) => x.status === 'missed')
            ? STATUS.missed
            : STATUS.pending;
        return (
          <div key={s.at} className={`md-dose${i === next ? ' next' : ''}`}>
            <b className="md-dose-t">{s.at}</b>
            <div className="md-dose-ms">
              {s.items.map((x) => (
                <span key={x.medication_id}>
                  <b>{x.name}</b>
                  <small>
                    {doseText(x.dose, x.dose_unit)}
                    {x.timing ? ` · ${TIMINGS[x.timing]}` : ''}
                  </small>
                </span>
              ))}
            </div>
            {i === next && st === STATUS.pending ? (
              <Pill tone="blue">下一次</Pill>
            ) : (
              <Pill tone={st.tone}>{st.text}</Pill>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function medLine(m: Med) {
  if (m.as_needed) return `${doseText(m.dose, m.dose_unit)} · 必要时吃`;
  return `${doseText(m.dose, m.dose_unit)} · 每天 ${m.times_per_day} 次 · ${m.times.join('、')}`;
}

function MedList({ meds, qs, whose }: { meds: Med[]; qs: string; whose: string }) {
  return (
    <>
      <div className="md-sec">
        <h3>{whose}在吃的药</h3>
        <span>{meds.length} 种</span>
      </div>
      {meds.length === 0 ? (
        <p className="md-empty">还没加药。拍一下药盒，管家帮您认药名和吃法。</p>
      ) : (
        <div className="r-card md-list">
          {meds.map((m) => (
            <Link key={m.id} to={`${BASE}/med/${m.id}${qs}`} className="md-li">
              <span className="md-pi" />
              <span className="md-li-tx">
                <b>{m.name}</b>
                <small>{medLine(m)}</small>
                {m.end_date && <small>吃到 {dayText(m.end_date)}</small>}
              </span>
              <ChevronRight size={18} className="md-chev" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/** 今天的药和在吃的药，带底部加药按钮。只在能看的时候挂上（看家人的，或自己同意过），没同意不发请求。 */
function Board({ id, qs, viewing, top }: { id?: number; qs: string; viewing?: Person; top: ReactNode }) {
  const navigate = useNavigate();
  const [today, reloadToday, todayErr] = useLoad(() => getToday(id), [id]);
  const [meds, reloadMeds, medsErr] = useLoad(() => getMeds(id), [id]);
  const error = todayErr || medsErr;
  return (
    <>
      <div className="r-scroll">
        {top}
        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              reloadToday();
              reloadMeds();
            }}
          />
        ) : (
          <>
            {viewing && (
              <p className="md-for">
                您在看{viewing.name}的用药（{viewing.kind === 'authorized' ? '老人档案里有家属授权' : '同户家人'}
                ）。帮着加药、改提醒时间，{viewing.name}那边也能看到。
              </p>
            )}
            {today ? <TodayCard today={today} /> : <Loading />}
            {meds && <MedList meds={meds} qs={qs} whose={viewing ? viewing.name : '我'} />}
          </>
        )}
      </div>
      {!error && (
        <div className="md-actions">
          <Button kind="ghost" onClick={() => navigate(`${BASE}/add${qs}`)}>
            <PencilLine size={18} />
            手动填
          </Button>
          <Button onClick={() => navigate(`${BASE}/scan${qs}`)}>
            <Camera size={18} />
            拍药盒加药
          </Button>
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
  const top = people && <Who people={people} current={id} />;
  const ready = id !== undefined || consent?.agreed;
  return (
    <div className="r-page">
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
            <Loading />
          )}
        </div>
      )}
    </div>
  );
}
