import {
  Camera,
  ChevronRight,
  Droplet,
  Gauge,
  HeartPulse,
  LineChart,
  PencilLine,
  ShieldCheck,
  Smartphone,
  Stethoscope,
  TriangleAlert,
  Weight,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import {
  BASE,
  dayText,
  getOverview,
  getPeople,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  shortValue,
  TONE,
  timeText,
} from '../api';
import { usePatient } from '../patient';
import { Who } from './Who';

export const KIND_ICONS: Record<Kind, ReactNode> = {
  bp: <Gauge size={18} />,
  glucose: <Droplet size={18} />,
  hr: <HeartPulse size={18} />,
  weight: <Weight size={18} />,
};

export default function Home() {
  const { id, qs, amp } = usePatient();
  const [people] = useLoad(getPeople, []);
  const [data, reload, error] = useLoad(() => getOverview(id), [id]);
  const whose = data && !data.person.me ? `${data.person.name}` : '我';

  return (
    <div className="r-page cr-page">
      <NavBar title="慢病管理" />
      <div className="r-scroll cr-scroll">
        {people && <Who people={people} current={id} path={BASE} />}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <section className="cr-today">
              <div>
                <small>
                  {whose}今天 · {dayText(data.today)}
                </small>
                <h2>{data.measured_today ? `已经记了 ${data.measured_today} 次` : '今天还没量'}</h2>
                <p>早上起床后、晚上睡前各量一次血压，记下来医生看得更准。</p>
              </div>
              <div className="cr-today-btns">
                <Link className="r-btn" to={`${BASE}/add?kind=bp${amp}`}>
                  <PencilLine size={18} />
                  记一笔
                </Link>
                <Link className="r-btn ghost" to={`${BASE}/scan${qs}`}>
                  <Camera size={18} />
                  拍血压计
                </Link>
              </div>
            </section>

            <div className="cr-grid">
              {KINDS.map((k) => {
                const r = data.latest[k];
                return (
                  <Link key={k} className="cr-cell" to={`${BASE}/trend?kind=${k}${amp}`}>
                    <span className="cr-cell-head">
                      <i className={`cr-ic ${k}`}>{KIND_ICONS[k]}</i>
                      {KIND_NAMES[k]}
                    </span>
                    {r ? (
                      <>
                        <b className={r.level === 'urgent' ? 'urgent' : ''}>
                          {shortValue(r)}
                          <small>{KIND_UNITS[k]}</small>
                        </b>
                        <span className="cr-cell-foot">
                          <Pill tone={TONE[r.level]}>{r.level_name || r.level_text}</Pill>
                          <small>{timeText(r.measured_at)}</small>
                        </span>
                      </>
                    ) : (
                      <span className="cr-cell-none">还没记过</span>
                    )}
                  </Link>
                );
              })}
            </div>

            <h3 className="r-sec-title">最近 7 天的提醒</h3>
            {data.alerts.length === 0 ? (
              <div className="r-card cr-ok">
                <ShieldCheck size={20} />
                最近 7 天没有异常，继续保持
              </div>
            ) : (
              <ul className="cr-alerts">
                {data.alerts.map((a) => (
                  <li key={a.id} className={a.level}>
                    <TriangleAlert size={18} />
                    <div>
                      <b>
                        {a.kind_name} {a.text} · {a.level_name}
                      </b>
                      <small>{timeText(a.measured_at)}</small>
                      <p>{a.advice}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3 className="r-sec-title">家庭医生</h3>
            <Link className="cr-row" to={`${BASE}/followups${qs}`}>
              <i className="cr-row-ic">
                <Stethoscope size={20} />
              </i>
              <div className="cr-row-tx">
                <b>随访记录</b>
                <small>
                  {data.next_followup?.next_on
                    ? `下次随访 ${dayText(data.next_followup.next_on)} · ${data.next_followup.doctor}医生`
                    : '看医生每次随访说了什么'}
                </small>
              </div>
              <ChevronRight size={18} className="cr-row-go" />
            </Link>
            <Link className="cr-row" to={`${BASE}/trend?kind=bp${amp}`}>
              <i className="cr-row-ic">
                <LineChart size={20} />
              </i>
              <div className="cr-row-tx">
                <b>趋势</b>
                <small>最近 7 天、30 天的变化</small>
              </div>
              <ChevronRight size={18} className="cr-row-go" />
            </Link>
            <Link className="cr-row" to={`${BASE}/devices${qs}`}>
              <i className="cr-row-ic">
                <Smartphone size={20} />
              </i>
              <div className="cr-row-tx">
                <b>{data.person.me ? '我的设备' : '设备'}</b>
                <small>{data.devices ? `绑定了 ${data.devices} 台` : '绑定血压计、血糖仪，测完自动记上'}</small>
              </div>
              <ChevronRight size={18} className="cr-row-go" />
            </Link>

            <p className="cr-note">
              <ShieldCheck size={16} />
              只有本人、同住的家人和老人档案里授权的家属能看；有异常会提醒本人和授权家属。
            </p>
            <p className="cr-note">
              <TriangleAlert size={16} />
              {data.disclaimer}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
