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
import { ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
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
          <HomeSkeleton />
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

/** 首页骨架：「今天」卡（日期、几次、两行说明、两个按钮）、四宫格（指标名照常，数值 + 状态/时间灰掉）、最近提醒两条（标题、时间、两行建议）、家庭医生三行、两段说明 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <section className="cr-today">
        <Sk w={104} h={13} />
        <Sk w="46%" h={22} style={{ margin: '8px 0 0' }} />
        <SkText widths={['94%', '40%']} size={14} gap={10} style={{ margin: '12px 0 20px' }} />
        <div className="cr-today-btns">
          <Sk w="100%" h={44} r={12} />
          <Sk w="100%" h={44} r={12} />
        </div>
      </section>
      <div className="cr-grid">
        {KINDS.map((k) => (
          <div key={k} className="cr-cell">
            <span className="cr-cell-head">
              <i className={`cr-ic ${k}`}>{KIND_ICONS[k]}</i>
              {KIND_NAMES[k]}
            </span>
            <Sk w={k === 'bp' ? '72%' : '48%'} h={26} r={8} />
            <span className="cr-cell-foot">
              <Sk w={k === 'bp' || k === 'glucose' ? 84 : 44} h={22} />
              <Sk w={100} h={13} style={{ margin: '3px 0' }} />
            </span>
          </div>
        ))}
      </div>
      <h3 className="r-sec-title">最近 7 天的提醒</h3>
      <ul className="cr-alerts">
        {['78%', '88%'].map((w) => (
          <li key={w}>
            <Sk w={18} h={18} r={5} />
            <div className="cr-sk-alert">
              <Sk w={w} h={16} />
              <Sk w={88} h={13} />
              <SkText widths={['100%', '30%']} size={13} gap={8} />
            </div>
          </li>
        ))}
      </ul>
      <h3 className="r-sec-title">家庭医生</h3>
      {['32%', '18%', '30%'].map((w, i) => (
        <div key={w} className="cr-row">
          <Sk w={40} h={40} r={12} />
          <div className="cr-row-tx">
            <Sk w={w} h={17} />
            <Sk w={['62%', '44%', '70%'][i]} h={13} style={{ marginTop: 7 }} />
          </div>
          <Sk w={18} h={18} r={4} />
        </div>
      ))}
      <div className="cr-note">
        <SkText widths={['100%', '64%']} size={13} gap={8} style={{ flex: 1 }} />
      </div>
    </Skeleton>
  );
}
