import {
  BatteryCharging,
  BatteryLow,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  PersonStanding,
  ShieldAlert,
  Smile,
  UserRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import {
  BASE,
  CHECKIN_TEXT,
  checkin,
  dayText,
  demoBack,
  demoFall,
  demoLeave,
  type ElderStatus,
  getHome,
  type HomeData,
  sos,
  tone,
  when,
} from '../api';

import { CARE_PATH, DUTY_CARE_PATH, FAMILY_CARE_PATH } from '../careApi';

const HOLD_MS = 2000;
const RING_R = 54;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_R;

/** 一键呼救：按住 2 秒，SVG 圆环走满才发出；中途松手不算（防误触，零 CSS 渐变）。 */
function SosButton({ onDone }: { onDone: (alertId: number) => void }) {
  const toast = useToast();
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef(0);
  const raf = useRef(0);
  const fired = useRef(false);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const fire = (held: number) => {
    fired.current = true;
    setBusy(true);
    navigator.vibrate?.(200);
    sos(held).then(
      (a) => {
        setBusy(false);
        setProgress(0);
        onDone(a.id);
      },
      (e: Error) => {
        setBusy(false);
        setProgress(0);
        toast(e.message, 'err');
      },
    );
  };
  const tick = () => {
    const held = performance.now() - start.current;
    const next = Math.min(1, held / HOLD_MS);
    setProgress(next);
    if (held >= HOLD_MS) fire(Math.round(held));
    else raf.current = requestAnimationFrame(tick);
  };
  const down = () => {
    if (busy) return;
    fired.current = false;
    start.current = performance.now();
    raf.current = requestAnimationFrame(tick);
  };
  const up = () => {
    cancelAnimationFrame(raf.current);
    if (!fired.current && progress > 0) {
      setProgress(0);
      if (progress < 1) toast('还没满 2 秒，已取消呼救（防误触）');
    }
  };
  const remainSec = Math.max(0.1, (HOLD_MS * (1 - progress)) / 1000).toFixed(1);
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  return (
    <button
      type="button"
      className={`eg-sos${progress > 0 ? ' holding' : ''}`}
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      disabled={busy}
      aria-label="一键呼救，按住 2 秒触发"
    >
      <svg className="eg-sos-svg" viewBox="0 0 120 120" aria-hidden="true">
        <circle className="eg-sos-track" cx="60" cy="60" r={RING_R} />
        <circle
          className="eg-sos-arc"
          cx="60"
          cy="60"
          r={RING_R}
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="eg-sos-in">
        <ShieldAlert size={44} strokeWidth={1.9} />
        <b>{busy ? '正在呼救…' : '一键呼救'}</b>
        <small>{progress > 0 ? `继续按住 ${remainSec} 秒…` : '按住 2 秒防误触'}</small>
      </span>
    </button>
  );
}

/** 老人本人页顶部的物理呼救器在线与电量状态条 */
function SelfDeviceStrip({ e }: { e: ElderStatus }) {
  if (!e.device) {
    return (
      <div className="eg-self-dev off" role="status">
        <WifiOff size={18} aria-hidden="true" />
        <span>未绑定居家呼救器 · 手机端可正常报平安与呼救</span>
      </div>
    );
  }
  const lowBattery = e.device.battery !== null && e.device.battery < 20;
  const cls = !e.device.online ? 'off' : lowBattery ? 'warn' : 'on';
  return (
    <div className={`eg-self-dev ${cls}`} role="status">
      {!e.device.online ? (
        <WifiOff size={18} aria-hidden="true" />
      ) : lowBattery ? (
        <BatteryLow size={18} aria-hidden="true" />
      ) : (
        <BatteryCharging size={18} aria-hidden="true" />
      )}
      <span>
        {e.device.online ? '居家呼救器在线' : '居家呼救器离线 · 请检查电源'}
        {e.device.battery !== null
          ? lowBattery
            ? ` · 电量仅 ${e.device.battery}%（请充电）`
            : ` · 电量 ${e.device.battery}%`
          : ''}
      </span>
    </div>
  );
}

/** 老人本人：超大高对比度「今天我很好」、2 秒防误触「一键呼救」、设备标签与外出暂停横幅。 */
function ElderSelf({ me, data, onChanged }: { me: ElderStatus; data: HomeData; onChanged: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const checkinButton = useRef<HTMLButtonElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash !== '#checkin') return;
    checkinButton.current?.scrollIntoView({ block: 'center' });
    checkinButton.current?.focus({ preventScroll: true });
  }, [hash]);
  const active = me.active_alert;
  const goAlert = (id: number) => navigate(`${BASE}/alert/${id}`);
  const ok = () => {
    if (busy === 'checkin') return;
    setBusy('checkin');
    checkin().then(
      () => {
        setBusy('');
        toast(me.checked_in_today ? '已更新最新平安时间' : '收到，今天平平安安');
        onChanged();
      },
      (e: Error) => {
        setBusy('');
        toast(e.message, 'err');
      },
    );
  };
  const fall = () => {
    setBusy('fall');
    demoFall().then(
      (a) => goAlert(a.id),
      (e: Error) => {
        setBusy('');
        toast(e.message, 'err');
      },
    );
  };
  if (!me.consent) {
    return (
      <div className="r-card eg-note">
        <b>还没签授权书</b>
        <p>银发守护要先签授权书才能用。请找物业管家签好，签完这里就能一键呼救、每天报平安。</p>
      </div>
    );
  }
  return (
    <div className="eg-self">
      <p className="eg-hello">
        {me.name}，{me.checked_in_today ? '今天已报平安，祝您顺心' : '早上好，点下方大按钮报个平安'}
      </p>

      <SelfDeviceStrip e={me} />

      {me.away && (
        <Link to={`${BASE}/elder/${me.id}/away`} className="eg-away-banner" role="status">
          <CalendarClock size={24} aria-hidden="true" />
          <span>
            <b>
              {me.away.now ? '外出暂停报平安中' : '已安排外出暂停'} · {dayText(me.away.from)}～{dayText(me.away.to)}
            </b>
            <small>
              {me.away.note ? `${me.away.note} · ` : ''}
              这几天不催报平安，遇到紧急情况呼救照常有效 · 点此调整
            </small>
          </span>
          <ChevronRight size={20} className="eg-chev" />
        </Link>
      )}

      {active && (
        <Link to={`${BASE}/alert/${active.id}`} className="eg-live" role="alert">
          <span className="eg-live-dot" />
          <span>
            <b>
              {active.kind_name} · {active.status_name}
            </b>
            <small>{when(active.created_at)} 发起，点这里看进展</small>
          </span>
          <ChevronRight size={22} />
        </Link>
      )}

      <button
        type="button"
        id="checkin"
        ref={checkinButton}
        className={`eg-ok${me.checked_in_today ? ' done' : ''}`}
        onClick={ok}
        disabled={busy === 'checkin'}
      >
        {me.checked_in_today ? <CheckCircle2 size={38} strokeWidth={2} /> : <Smile size={38} strokeWidth={2} />}
        <span>
          <b>{busy === 'checkin' ? '正在记录平安…' : me.checked_in_today ? '今天已报平安' : '今天我很好'}</b>
          <small>
            {me.checked_in_today
              ? `${when(me.last_checkin_at)} 已确认，家人放心了（再点可更新时间）`
              : me.away?.now
                ? '当前外出暂停中，点一下也能给家人报平安'
                : `每天 ${me.checkin_time} 前点一下，家人就放心`}
          </small>
        </span>
      </button>

      <SosButton onDone={goAlert} />
      <p className="eg-tip">
        遇到危险按住圆钮 2 秒，马上通知家人；{data.rules.escalate_seconds} 秒没人回应就叫物业上门。
      </p>

      <Link to={`${BASE}/elder/${me.id}/away`} className="eg-row big">
        <Emoji e="🧳" size={24} tile={44} color="#3370ff" />
        <span>
          <b>{me.away ? '管理外出暂停日期' : '要出门几天'}</b>
          <small>
            {me.away ? `${dayText(me.away.from)}～${dayText(me.away.to)} 不提醒报平安` : '出门探亲、住院这几天暂停提醒'}
          </small>
        </span>
        <ChevronRight size={22} className="eg-chev" />
      </Link>

      <a className="eg-row big call" href="tel:120">
        <Emoji e="🚑" size={24} tile={44} color="#d70015" />
        <span>
          <b>直接拨打 120</b>
          <small>呼救服务不能代替 120，情况危急先打 120</small>
        </span>
      </a>

      {data.demo && (
        <button type="button" className="eg-demo" onClick={fall} disabled={busy === 'fall'}>
          <PersonStanding size={18} strokeWidth={2} />
          {busy === 'fall' ? '正在模拟…' : '模拟跌倒雷达报一次跌倒（仅演示环境）'}
        </button>
      )}
    </div>
  );
}

function DeviceTag({ e }: { e: ElderStatus }) {
  if (!e.device) return <span className="eg-dev off">没装设备</span>;
  const lowBattery = e.device.battery !== null && e.device.battery < 20;
  const cls = !e.device.online ? 'off' : lowBattery ? 'warn' : 'on';
  return (
    <span className={`eg-dev ${cls}`}>
      {!e.device.online ? (
        <WifiOff size={13} strokeWidth={2.4} />
      ) : lowBattery ? (
        <BatteryLow size={13} strokeWidth={2.4} />
      ) : (
        <Wifi size={13} strokeWidth={2.4} />
      )}
      {e.device.online ? '设备在线' : '设备离线'}
      {e.device.battery !== null ? ` · ${e.device.battery}%` : ''}
    </span>
  );
}

/** 家属：我守护的老人，一位一张卡：今日报平安、设备、最近告警。 */
export function GuardCard({ e, i }: { e: ElderStatus; i: number }) {
  const last = e.active_alert ?? e.recent_alerts[0];
  return (
    <Link to={`${BASE}/elder/${e.id}`} className="eg-card eg-in" style={{ '--i': i } as CSSProperties}>
      <div className="eg-card-h">
        <span className="eg-av">{e.name.slice(-2)}</span>
        <span className="eg-card-n">
          <b>{e.name}</b>
          <small>
            {e.relation ? `您是${e.relation} · ` : ''}
            {e.age} 岁 · {e.house}
          </small>
        </span>
        <ChevronRight size={20} className="eg-chev" />
      </div>
      {e.active_alert && (
        <div className="eg-card-alert">
          <Emoji e="🚨" size={19} />
          <b>{e.active_alert.kind_name}</b>
          <span>
            {e.active_alert.status_name} · {when(e.active_alert.created_at)}
          </span>
        </div>
      )}
      <div className="eg-card-f">
        <span className={`eg-ck ${e.checkin_state}`}>
          {CHECKIN_TEXT[e.checkin_state]}
          {e.checkin_state === 'done' && e.last_checkin_at ? ` · ${when(e.last_checkin_at)}` : ''}
          {e.checkin_state === 'waiting' ? ` · ${e.checkin_time}` : ''}
        </span>
        <DeviceTag e={e} />
      </div>
      {last && !e.active_alert && (
        <p className="eg-card-last">
          最近告警：{last.kind_name} · {when(last.created_at)} · <Pill tone={tone(last)}>{last.status_name}</Pill>
        </p>
      )}
    </Link>
  );
}

function Guarded({ list }: { list: ElderStatus[] }) {
  if (list.length === 0) {
    return (
      <div className="eg-blank">
        <Emoji e="👵" size={30} tile={56} color="#e5484d" />
        <b>还没有守护的老人</b>
        <p>
          家里老人在物业建了老人档案、签了授权书，并把您的手机号登记为家属，这里就能看到 TA 每天报没报平安、有没有呼救。
        </p>
      </div>
    );
  }
  return (
    <div className="eg-cards">
      {list.map((e, i) => (
        <GuardCard key={e.id} e={e} i={i} />
      ))}
    </div>
  );
}

/** 演示时用老人的手机看：顶上一条，点了换回自己。 */
function DemoBar({ onLeave }: { onLeave: () => void }) {
  const back = demoBack();
  if (!back) return null;
  return (
    <div className="eg-demobar">
      <UserRound size={16} strokeWidth={2} />
      <span>正在用老人的手机演示</span>
      <button
        type="button"
        onClick={() => {
          demoLeave();
          onLeave();
        }}
      >
        切回我自己
      </button>
    </div>
  );
}

/** 首页骨架（按老人本人的版面）：我自己/我守护的切换 + 问候一行 + 大圆呼救按钮 + 两行说明 + 「今天我很好」大卡 + 外出暂停、拨 120 两行 */
function ElderHomeSkeleton() {
  return (
    <Skeleton>
      <div className="eg-tabs">
        <span className="eg-sk-tab on">
          <Sk w={52} h={17} />
        </span>
        <span className="eg-sk-tab">
          <Sk w={68} h={17} />
        </span>
      </div>
      <div className="eg-self">
        <Sk w="76%" h={24} r={8} style={{ margin: '20px 4px 4px' }} />
        <Sk w="100%" h={42} r={12} style={{ marginTop: 10 }} />
        <span className="eg-ok eg-sk-ok">
          <Sk w={38} h={38} r="50%" />
          <span>
            <Sk w={140} h={28} r={8} />
            <Sk w={190} h={16} style={{ marginTop: 6 }} />
          </span>
        </span>
        <Sk className="eg-sk-sos" r="50%" />
        <SkText widths={['86%', '44%']} size={17} gap={10} style={{ alignItems: 'center', marginTop: 18 }} />
        {[96, 120].map((w) => (
          <span key={w} className="eg-row big">
            <Sk w={44} h={44} r={14} />
            <span>
              <Sk w={w} h={21} r={8} />
              <Sk w="88%" h={16} style={{ marginTop: 4 }} />
            </span>
          </span>
        ))}
      </div>
    </Skeleton>
  );
}

/** 银发守护首页：老人本人看到大按钮；家属看到守护的老人。两种都有时顶上切换。 */
export default function Home() {
  const [data, reload, error] = useLoad(getHome, []);
  const [tab, setTab] = useState<'self' | 'family'>();
  // 有进行中的告警时每 5 秒刷新，家属那边点了确认、升级了值班都能看到
  const live = !!data && (!!data.me?.active_alert || data.guarded.some((e) => e.active_alert));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [live, reload]);
  const view = tab ?? (data?.me ? 'self' : 'family');
  return (
    <div className="r-page eg-page">
      <NavBar title="银发守护" />
      <div className="r-scroll">
        <DemoBar onLeave={reload} />
        {data && (
          <>
            <Link to={FAMILY_CARE_PATH} className="eg-row big eg-care-entry">
              <Emoji e="🤝" size={23} />
              <span>
                <strong>父母今日平安一页纸</strong>
                <small>多长辈切换、分项健康与提醒报平安</small>
              </span>
              <ChevronRight size={18} />
            </Link>
            <Link to="/s/vault/capsule" className="eg-row big eg-care-entry">
              <Emoji e="🔐" size={23} />
              <span>
                <strong>家庭私档 · 最小急救卡</strong>
                <small>本地加密血型、过敏原与入户指引，危急呼救按规调阅</small>
              </span>
              <ChevronRight size={18} />
            </Link>
          </>
        )}
        {data?.family_care_demo && (
          <>
            <Link to={CARE_PATH} className="eg-row big eg-care-entry">
              <Emoji e="🛡️" size={23} />
              <span>
                <strong>分项照护授权与上门核实</strong>
                <small>授权开关、请物业敲门看一眼与进度时间线</small>
              </span>
              <ChevronRight size={18} />
            </Link>
            <Link to={DUTY_CARE_PATH} className="eg-row big eg-care-entry">
              <Emoji e="📋" size={23} />
              <span>
                <strong>移动值班核实台</strong>
                <small>值班员手机接单、到场打卡与断网自动补录</small>
              </span>
              <ChevronRight size={18} />
            </Link>
          </>
        )}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ElderHomeSkeleton />
        ) : (
          <>
            {data.me && (
              <div className="eg-tabs" role="tablist">
                <button role="tab" aria-selected={view === 'self'} onClick={() => setTab('self')}>
                  我自己
                </button>
                <button role="tab" aria-selected={view === 'family'} onClick={() => setTab('family')}>
                  我守护的
                </button>
              </div>
            )}
            {view === 'self' && data.me ? (
              <ElderSelf me={data.me} data={data} onChanged={reload} />
            ) : (
              <>
                <div className="eg-sec">
                  <h3>我守护的老人</h3>
                  {data.guarded.length > 0 && <span>{data.guarded.length} 位</span>}
                </div>
                <Guarded list={data.guarded} />
                {data.guarded.length > 0 && (
                  <p className="eg-foot">
                    老人呼救或跌倒，会马上给您打电话、发短信和消息；{data.rules.escalate_seconds}{' '}
                    秒内没人点「我知道了」，物业值班会上门。过了报平安时间 {data.rules.remind_minutes}{' '}
                    分钟先提醒老人，再过 {data.rules.family_minutes} 分钟还没报就告诉您。
                  </p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
