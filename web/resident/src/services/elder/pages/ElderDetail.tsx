import { CalendarOff, ChevronRight, Clock3, Cpu, Smartphone, Users } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BASE, CHECKIN_TEXT, dayText, demoAsElder, getElder, getHome, tone, when } from '../api';

/** 老人详情骨架：报平安状态大卡（关系·年龄·房屋、状态大字、一行说明）+ 设备/报平安时间两格 + 外出暂停、登记家属两行 + 告警记录标题 + 三条告警 */
function ElderDetailSkeleton() {
  return (
    <Skeleton>
      <section className="eg-hero eg-sk-hero">
        <Sk w={200} h={13} />
        <Sk w={130} h={26} r={8} style={{ margin: '8px 0 4px' }} />
        <Sk w={170} h={15} />
      </section>
      <div className="eg-grid">
        {[64, 80].map((w) => (
          <div key={w} className="eg-tile">
            <Sk w={20} h={20} r={6} style={{ marginBottom: 4 }} />
            <Sk w={w} h={13} />
            <Sk w={56} h={22} r={8} style={{ margin: '3px 0' }} />
            <Sk w="80%" h={13} />
          </div>
        ))}
      </div>
      {[130, 90].map((w) => (
        <div key={w} className="eg-row static">
          <Sk w={22} h={22} r={6} />
          <span>
            <Sk w={w} h={17} />
            <SkText widths={['92%', '30%']} size={15} gap={7} style={{ marginTop: 4 }} />
          </span>
        </div>
      ))}
      <div className="eg-sec">
        <Sk w={76} h={19} r={8} />
        <Sk w={30} h={15} />
      </div>
      <ul className="eg-list">
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <span className="eg-sk-li">
              <Sk w={64} h={26} r={8} />
              <span className="eg-list-t">
                <Sk w={96} h={15} />
                <Sk w={64} h={13} style={{ marginTop: 4 }} />
              </span>
              <Sk w={52} h={22} />
            </span>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

/** 家属看一位老人：今天报没报平安、设备、外出暂停、告警记录（点进去看时间线）。 */
export default function ElderDetail() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const toast = useToast();
  const [e, reload, error] = useLoad(() => getElder(id), [id]);
  const [home] = useLoad(getHome, []);
  const [busy, setBusy] = useState(false);
  const isSelf = home?.me?.id === id;
  const asElder = () => {
    setBusy(true);
    demoAsElder(id).then(
      () => navigate(BASE, { replace: true }),
      (err: Error) => {
        setBusy(false);
        toast(err.message, 'err');
      },
    );
  };
  return (
    <div className="r-page eg-page">
      <NavBar title={e ? e.name : '老人详情'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !e ? (
          <ElderDetailSkeleton />
        ) : (
          <>
            <section className={`eg-hero ${e.checkin_state}`}>
              <small>
                {e.relation ? `您是${e.relation} · ` : ''}
                {e.age} 岁 · {e.house}
              </small>
              <h2>{CHECKIN_TEXT[e.checkin_state]}</h2>
              <p>
                {e.checkin_state === 'done'
                  ? `${when(e.last_checkin_at)} 报的平安`
                  : e.checkin_state === 'away'
                    ? `${dayText(e.away?.from ?? '')}～${dayText(e.away?.to ?? '')}${e.away?.note ? ` · ${e.away.note}` : ''}`
                    : `每天 ${e.checkin_time} 报平安${e.checkin_state === 'late' ? '，方便的话打个电话问问' : ''}`}
              </p>
            </section>

            {e.active_alert && (
              <Link to={`${BASE}/alert/${e.active_alert.id}`} className="eg-live" role="alert">
                <span className="eg-live-dot" />
                <span>
                  <b>
                    {e.active_alert.kind_name} · {e.active_alert.status_name}
                  </b>
                  <small>{when(e.active_alert.created_at)} · 点这里确认、看进展</small>
                </span>
                <ChevronRight size={22} />
              </Link>
            )}

            <div className="eg-grid">
              <div className="eg-tile">
                <Cpu size={20} strokeWidth={1.8} />
                <small>呼救设备</small>
                <b className={e.device?.online ? 'ok' : 'bad'}>
                  {e.device ? (e.device.online ? '在线' : '离线') : '没装'}
                </b>
                <span>
                  {e.device
                    ? `${e.device.id}${e.device.battery !== null ? ` · 电量 ${e.device.battery}%` : ''}`
                    : '找物业登记安装'}
                </span>
              </div>
              <div className="eg-tile">
                <Clock3 size={20} strokeWidth={1.8} />
                <small>报平安时间</small>
                <b>{e.checkin_time}</b>
                <span>{e.last_checkin ? `上次 ${dayText(e.last_checkin)}` : '还没报过'}</span>
              </div>
            </div>

            <Link to={`${BASE}/elder/${e.id}/away`} className="eg-row">
              <CalendarOff size={22} strokeWidth={1.8} />
              <span>
                <b>{e.away ? '外出暂停报平安' : '帮老人设外出暂停'}</b>
                <small>
                  {e.away ? `${dayText(e.away.from)}～${dayText(e.away.to)} 不提醒、不告警` : '出门、住院这几天不提醒'}
                </small>
              </span>
              <ChevronRight size={20} className="eg-chev" />
            </Link>
            <div className="eg-row static">
              <Users size={22} strokeWidth={1.8} />
              <span>
                <b>登记的家属</b>
                <small>{e.contacts.map((c) => `${c.relation} ${c.name}`).join('、')} · 呼救时按这个顺序通知</small>
              </span>
            </div>

            <div className="eg-sec">
              <h3>告警记录</h3>
              <span>{e.recent_alerts.length} 条</span>
            </div>
            {e.recent_alerts.length === 0 ? (
              <p className="eg-none">还没有告警，平平安安</p>
            ) : (
              <ul className="eg-list">
                {e.recent_alerts.map((a, i) => (
                  <li key={a.id} className="eg-in" style={{ '--i': i } as CSSProperties}>
                    <Link to={`${BASE}/alert/${a.id}`}>
                      <span className={`eg-k ${a.kind}`}>{a.kind_name}</span>
                      <span className="eg-list-t">
                        <b>{when(a.created_at)}</b>
                        <small>{a.source_name || '规则引擎'}</small>
                      </span>
                      <Pill tone={tone(a)}>{a.status_name}</Pill>
                      <ChevronRight size={18} className="eg-chev" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            {home?.demo && !isSelf && (
              <button type="button" className="eg-demo" onClick={asElder} disabled={busy}>
                <Smartphone size={18} strokeWidth={2} />
                {busy ? '正在切换…' : `用${e.name}的手机看看（仅演示环境）`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
