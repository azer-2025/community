import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { type Dose, dayText, doseText, getMed, type MedDetail, setTimes, stopMed } from '../api';
import { usePatient } from '../patient';
import { BASE } from './Home';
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
  return (
    <div className="r-card md-week">
      <table>
        <thead>
          <tr>
            <td />
            {days.map((d, i) => (
              <td key={d}>{i === DAYS - 1 ? '今天' : dayText(d).replace('月', '/').replace('日', '')}</td>
            ))}
          </tr>
        </thead>
        <tbody>
          {m.times.map((t) => (
            <tr key={t}>
              <td>{t}</td>
              {days.map((d) => {
                const dose = at.get(`${d}T${t}`);
                return (
                  <td key={d}>
                    <i className={`md-dot ${dose?.status ?? ''}`} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="md-lgd">
        <span>
          <i className="md-dot taken" />
          吃了
        </span>
        <span>
          <i className="md-dot missed" />
          没吃
        </span>
        <span>
          <i className="md-dot pending" />
          等着吃
        </span>
      </div>
      {m.history.length === 0 && <p className="md-sub">还没有服药记录。到点提醒上线后，每次吃没吃会记在这里。</p>}
    </div>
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
    <>
      <h3 className="r-sec-title">每天几点提醒</h3>
      <div className="r-card md-times">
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
    </>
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
    <div className="r-page">
      <NavBar title={m?.name ?? '药品'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !m ? (
          <Loading />
        ) : (
          <>
            <div className="r-card md-kvs">
              <div>
                <span>怎么吃</span>
                <b>
                  每次 {doseText(m.dose, m.dose_unit)}
                  {m.as_needed ? '，必要时吃' : `，每天 ${m.times_per_day} 次`}
                  {m.timing ? `，${m.timing_text}` : ''}
                </b>
              </div>
              {m.spec && (
                <div>
                  <span>规格</span>
                  <b>{m.spec}</b>
                </div>
              )}
              <div>
                <span>从哪天开始</span>
                <b>{dayText(m.start_date)}</b>
              </div>
              <div>
                <span>吃到</span>
                <b>{m.end_date ? `${dayText(m.end_date)}，过了这天不再提醒` : '一直吃'}</b>
              </div>
              {m.note && (
                <div>
                  <span>备注</span>
                  <b>{m.note}</b>
                </div>
              )}
              {m.from_scan && <small className="md-sub">拍药盒认的，居民核对过</small>}
            </div>
            {!m.as_needed && !m.stopped && <EditTimes key={m.times.join()} m={m} onSaved={reload} />}
            {!m.as_needed && (
              <>
                <h3 className="r-sec-title">这一周</h3>
                <Week m={m} />
              </>
            )}
            {!m.stopped &&
              (ask ? (
                <div className="r-card md-stop">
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
                </div>
              ) : (
                <div className="md-pad">
                  <Button block kind="ghost" onClick={() => setAsk(true)}>
                    停用这个药
                  </Button>
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  );
}
