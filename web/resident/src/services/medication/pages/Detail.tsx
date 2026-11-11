import { CalendarDays, Check, Flag, NotebookPen, Sparkles, X } from 'lucide-react';
import { type CSSProperties, Fragment, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { type Dose, dayText, doseText, getMed, type MedDetail, setTimes, stopMed } from '../api';
import { hueOf, MedIcon, stagger } from '../look';
import { usePatient } from '../patient';
import { BASE, courseOf } from './Home';
import { TimeField } from './TimeField';

const DAYS = 7;

/** 北京日期 YYYY-MM-DD，往前推 n 天 */
function dayBefore(n: number) {
  const d = new Date(Date.now() - n * 86_400_000);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

/** 这一周每个提醒时刻吃没吃：服药记录由到点提醒生成（A4-36），没有记录的格子是空的 */
function Week({ m }: { m: MedDetail }) {
  const days = Array.from({ length: DAYS }, (_, i) => dayBefore(DAYS - 1 - i));
  const at = new Map<string, Dose>();
  for (const d of m.history) at.set(d.due_at.slice(0, 16), d);
  const taken = m.history.filter((d) => d.status === 'taken').length;
  const counted = m.history.filter((d) => d.status !== 'pending').length;
  return (
    <section className="md-card md-in" style={stagger(3)}>
      <div className="md-card-h">
        <h3>这一周</h3>
        {counted > 0 && (
          <span className="md-rate">
            按时吃了 <b>{Math.round((taken / counted) * 100)}%</b>
          </span>
        )}
      </div>
      <div className="md-week" style={{ '--cols': DAYS } as CSSProperties}>
        <span />
        {days.map((d, i) => (
          <small key={d} className={i === DAYS - 1 ? 'today' : ''}>
            {i === DAYS - 1 ? '今天' : `${Number(d.slice(8))}日`}
          </small>
        ))}
        {m.times.map((t, r) => (
          <Fragment key={t}>
            <small className="md-week-t">{t}</small>
            {days.map((d, c) => {
              const dose = at.get(`${d}T${t}`);
              const st = dose?.status ?? 'none';
              return (
                <i key={d} className={`md-cell ${st}`} style={stagger(r * DAYS + c)}>
                  {st === 'taken' ? (
                    <Check size={13} strokeWidth={3} />
                  ) : st === 'missed' ? (
                    <X size={13} strokeWidth={3} />
                  ) : null}
                </i>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="md-lgd">
        <span>
          <i className="md-cell taken" />
          吃了
        </span>
        <span>
          <i className="md-cell missed" />
          没吃
        </span>
        <span>
          <i className="md-cell none" />
          没记录
        </span>
      </div>
      {m.history.length === 0 && <p className="md-sub">还没有服药记录。到点提醒上线后，每次吃没吃会记在这里。</p>}
    </section>
  );
}

function EditTimes({ m, onSaved }: { m: MedDetail; onSaved: () => void }) {
  const toast = useToast();
  const [times, setT] = useState(m.times);
  const [busy, setBusy] = useState(false);
  const changed = times.join() !== m.times.join();
  const save = () => {
    setBusy(true);
    setTimes(m.id, times).then(
      () => {
        setBusy(false);
        toast('提醒时间改好了');
        onSaved();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <section className="md-card md-in" style={stagger(2)}>
      <div className="md-card-h">
        <h3>每天几点提醒</h3>
        <span>点时间可以改</span>
      </div>
      <div className="md-times">
        {times.map((t, i) => (
          <TimeField
            key={m.times[i]}
            label={`第 ${i + 1} 次`}
            value={t}
            onChange={(v) => setT(times.map((x, j) => (j === i ? v : x)))}
          />
        ))}
        {changed && (
          <Button block loading={busy} onClick={save}>
            保存提醒时间
          </Button>
        )}
      </div>
    </section>
  );
}

/** 药品详情（原型 A1-52「药品详情」）：吃法、吃到哪天、这一周吃没吃、改提醒时间、停用。 */
export default function Detail() {
  const { id = '' } = useParams();
  const { qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [m, reload, error] = useLoad(() => getMed(id), [id]);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const course = m ? courseOf(m) : null;
  const stop = () => {
    if (!m) return;
    setBusy(true);
    stopMed(m.id).then(
      () => {
        toast(`已停用${m.name}`);
        navigate(`${BASE}${qs}`, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-page md-page">
      <NavBar title={m?.name ?? '药品'} />
      <div className="r-scroll md-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !m ? (
          <Loading />
        ) : (
          <>
            <section className="md-dh md-in" style={{ ...stagger(0), '--hue': hueOf(m.name) } as CSSProperties}>
              <MedIcon name={m.name} unit={m.dose_unit} route={m.route} size={60} />
              <h2>{m.name}</h2>
              {m.spec && <small>{m.spec}</small>}
              <div className="md-tags">
                <span>每次 {doseText(m.dose, m.dose_unit)}</span>
                <span>{m.as_needed ? '必要时吃' : `每天 ${m.times_per_day} 次`}</span>
                {m.timing && <span>{m.timing_text}</span>}
                {m.stopped && <span className="off">已停用</span>}
              </div>
            </section>
            <section className="md-card md-kvs md-in" style={stagger(1)}>
              <div>
                <CalendarDays size={18} />
                <span>开始</span>
                <b>{dayText(m.start_date)}</b>
              </div>
              <div>
                <Flag size={18} />
                <span>吃到</span>
                <b>{m.end_date ? `${dayText(m.end_date)}，之后不再提醒` : '一直吃'}</b>
              </div>
              {course && (
                <div className="md-course md-course-l">
                  <span className="md-course-bar">
                    <i style={{ '--w': course.ratio, '--hue': hueOf(m.name) } as CSSProperties} />
                  </span>
                  <small>
                    {course.total} 天的疗程，{course.left > 0 ? `还剩 ${course.left} 天` : '今天是最后一天'}
                  </small>
                </div>
              )}
              {m.note && (
                <div>
                  <NotebookPen size={18} />
                  <span>备注</span>
                  <b>{m.note}</b>
                </div>
              )}
              {m.from_scan && (
                <div>
                  <Sparkles size={18} />
                  <span>来源</span>
                  <b>拍药盒认的，核对过</b>
                </div>
              )}
            </section>
            {!m.as_needed && !m.stopped && <EditTimes key={m.times.join()} m={m} onSaved={reload} />}
            {!m.as_needed && <Week m={m} />}
            {!m.stopped &&
              (ask ? (
                <section className="md-card md-stop md-in">
                  <b>停用{m.name}？</b>
                  <p className="md-sub">停用后不再提醒，以前的记录还在。医生让停药再停。</p>
                  <div className="md-row">
                    <Button kind="ghost" onClick={() => setAsk(false)}>
                      取消
                    </Button>
                    <Button kind="danger" loading={busy} onClick={stop}>
                      停用
                    </Button>
                  </div>
                </section>
              ) : (
                <button className="md-stop-btn md-in" style={stagger(4)} onClick={() => setAsk(true)}>
                  停用这个药
                </button>
              ))}
          </>
        )}
      </div>
    </div>
  );
}
