import { Camera, Check, ChevronRight, HeartPulse, PencilLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import {
  BASE,
  dayText,
  getOverview,
  getPeople,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  type Reading,
  shortValue,
  TONE,
  timeText,
} from '../api';
import { NavBar } from '../ChronicNavBar';
import { usePatient } from '../patient';
import { Who } from './Who';

/** 四项指标的 emoji 和方块底色 */
const KIND_LOOK: Record<Kind, [string, string]> = {
  bp: ['🩺', '#ff3b30'],
  glucose: ['🩸', '#ff9500'],
  hr: ['💓', '#ff3b30'],
  weight: ['⚖️', '#34c759'],
};

/** 指标格子左上角的浅色方块图标 */
function KindIcon({ k }: { k: Kind }) {
  const [e, color] = KIND_LOOK[k];
  return <Emoji e={e} size={16} tile={28} color={color} />;
}

function Reminders({ alerts, amp }: { alerts: Reading[]; amp: string }) {
  return (
    <>
      {alerts.length > 0 && <h3 className="r-sec-title">最近 7 天的提醒</h3>}
      {alerts.length === 0 ? (
        <div className="r-card cr-ok">
          <span className="cr-check" aria-hidden>
            <Check size={15} strokeWidth={3} />
          </span>
          最近 7 天的记录没有异常提醒
        </div>
      ) : (
        <ul className="cr-alerts">
          {alerts.map((a) => (
            <li key={a.id} className={a.level}>
              <Emoji
                e={a.level === 'urgent' ? '🚨' : '⚠️'}
                size={21}
                tile={40}
                color={a.level === 'urgent' ? 'var(--red)' : 'var(--orange)'}
              />
              <div>
                <b>
                  {a.kind_name} {a.text} · {a.level_name}
                </b>
                <small>{timeText(a.measured_at)}</small>
                <p>{a.advice}</p>
                {a.level !== 'urgent' && (
                  <Link className="r-btn ghost" to={`${BASE}/add?kind=${a.kind}${amp}`}>
                    同项复测
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function Home() {
  const { id, qs, amp } = usePatient();
  const [people] = useLoad(getPeople, []);
  const [overview, reload, error] = useLoad(() => getOverview(id), [id]);
  // 切换家人时，旧读数不能显示在新名字下面，也不能带着新成员的参数跳转。
  const data = (id === undefined ? overview?.person.me : overview?.person.id === id) ? overview : undefined;
  const whose = data && !data.person.me ? `${data.person.name} · ` : '';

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
              {/* 接口只有记录次数，没有每日目标。圆形心电图是图标，不暗示达标进度。 */}
              <span className="cr-emblem" aria-hidden>
                <HeartPulse strokeWidth={1.65} />
              </span>
              <div className="cr-summary">
                <small>
                  {whose}今天 · {dayText(data.today)}
                </small>
                <h2>{data.measured_today ? `已经记了 ${data.measured_today} 次` : '今天还没记录'}</h2>
                <p>早起和睡前各量一次血压，记录下来方便医生查看。</p>
              </div>
            </section>

            {data.alerts.length > 0 && <Reminders alerts={data.alerts} amp={amp} />}
            <h3 className="r-sec-title">最近测量</h3>
            <div className="cr-grid">
              {KINDS.map((k) => {
                const r = data.latest[k];
                return (
                  <Link key={k} className="cr-cell" to={`${BASE}/trend?kind=${k}${amp}`}>
                    <span className="cr-cell-head">
                      <KindIcon k={k} />
                      {KIND_NAMES[k]}
                      <ChevronRight size={16} className="cr-row-go" aria-hidden />
                    </span>
                    {r ? (
                      <>
                        <b className={r.level === 'urgent' ? 'urgent' : ''}>
                          <span>{shortValue(r)}</span>
                          <small>{KIND_UNITS[k]}</small>
                        </b>
                        <span className="cr-cell-foot">
                          <Pill tone={TONE[r.level]}>{r.level_name || r.level_text}</Pill>
                          <time dateTime={r.measured_at}>{timeText(r.measured_at)}</time>
                        </span>
                      </>
                    ) : (
                      <span className="cr-cell-none">还没记过</span>
                    )}
                  </Link>
                );
              })}
            </div>

            {!data.alerts.length && <Reminders alerts={data.alerts} amp={amp} />}

            <h3 className="r-sec-title">家庭医生</h3>
            <Link className="cr-row" to={`${BASE}/followups${qs}`}>
              <Emoji e="👨‍⚕️" size={21} tile={40} color="#3370ff" />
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
              <Emoji e="📈" size={21} tile={40} color="#3370ff" />
              <div className="cr-row-tx">
                <b>趋势</b>
                <small>最近 7 天、30 天的变化</small>
              </div>
              <ChevronRight size={18} className="cr-row-go" />
            </Link>
            <Link className="cr-row" to={`${BASE}/devices${qs}`}>
              <Emoji e="📱" size={21} tile={40} color="#3370ff" />
              <div className="cr-row-tx">
                <b>{data.person.me ? '我的设备' : '设备'}</b>
                <small>{data.devices ? `绑定了 ${data.devices} 台` : '绑定血压计、血糖仪，测完自动记上'}</small>
              </div>
              <ChevronRight size={18} className="cr-row-go" />
            </Link>

            <p className="cr-note">
              <Emoji e="🔒" size={17} />
              只有本人、同住的家人和老人档案里授权的家属能看；有异常会提醒本人和授权家属。
            </p>
            <p className="cr-note">
              <Emoji e="⚠️" size={17} />
              {data.disclaimer}
            </p>
          </>
        )}
      </div>
      {data && !error && (
        <div className="cr-actions cr-dock">
          <Link className="r-btn ghost" to={`${BASE}/add?kind=bp${amp}`}>
            <PencilLine size={20} />
            记一笔
          </Link>
          <Link className="r-btn primary" to={`${BASE}/scan${qs}`}>
            <Camera size={20} />
            拍血压计
          </Link>
        </div>
      )}
    </div>
  );
}

/** 与实页同尺寸的摘要和最近测量占位，不预设测量值和分级。 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <section className="cr-today">
        <Sk className="cr-emblem" r="50%" />
        <div className="cr-summary">
          <Sk w={104} h={13} />
          <Sk w="72%" h={24} />
          <SkText widths={['100%', '76%']} size={14} gap={7} />
        </div>
      </section>
      <h3 className="r-sec-title">最近测量</h3>
      <div className="cr-grid">
        {KINDS.map((k) => (
          <div key={k} className="cr-cell">
            <span className="cr-cell-head">
              <KindIcon k={k} />
              {KIND_NAMES[k]}
            </span>
            <Sk w={k === 'bp' ? '72%' : '48%'} h={26} r={8} />
            <span className="cr-cell-foot">
              <Sk w={k === 'bp' || k === 'glucose' ? 84 : 44} h={22} />
              <Sk w="76%" h={13} style={{ margin: '3px 0' }} />
            </span>
          </div>
        ))}
      </div>
      <h3 className="r-sec-title">最近 7 天的提醒</h3>
      <ul className="cr-alerts">
        {['78%', '88%'].map((w) => (
          <li key={w}>
            <Sk w={19} h={19} r={5} />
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
          <Sk w={40} h={40} r={13} />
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
