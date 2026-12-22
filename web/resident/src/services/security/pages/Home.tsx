import { ChevronRight, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { ago, BASE, type Device, getHome, type SecEvent, setArm, simulate } from '../api';
import { DeviceIcon, LEVEL_TONE } from '../look';

/** 时间线里的一条：设备图标、事件名、哪个设备、多久前；撤防时没推的标出来 */
export function EventRow({ e }: { e: SecEvent }) {
  return (
    <li>
      <Link to={`${BASE}/events/${e.id}`} className={`sc-ev ${e.level}`}>
        <DeviceIcon kind={e.device.kind} size={38} />
        <span className="sc-ev-t">
          <b>
            {e.kind_name}
            {e.status === 'new' ? (
              <Pill tone={LEVEL_TONE[e.level]}>{e.level_name}</Pill>
            ) : (
              <Pill tone="gray">{e.status_name}</Pill>
            )}
          </b>
          <small>
            {e.device.name || e.device.kind_name} · {ago(e.at)}
            {!e.notified && ' · 撤防中没推送'}
          </small>
        </span>
        {e.snapshot && <img className="sc-ev-shot" src={e.snapshot} alt="" loading="lazy" />}
        <ChevronRight size={16} className="sc-chev" />
      </Link>
    </li>
  );
}

/** 演示环境：选一个设备、一种事件，模拟设备推一条（截图是画出来的示意图） */
function Simulator({ devices, onDone }: { devices: Device[]; onDone: (e: SecEvent) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const fire = (d: Device, kind: string) => {
    setBusy(`${d.id}:${kind}`);
    simulate(d.id, kind).then(
      (e) => {
        setBusy('');
        setOpen(false);
        toast(
          e.notified
            ? `模拟了「${e.kind_name}」，已推给家里 ${e.notified} 人`
            : `模拟了「${e.kind_name}」，撤防中只记不推`,
        );
        onDone(e);
      },
      (err: Error) => {
        setBusy('');
        toast(err.message, 'err');
      },
    );
  };
  if (!devices.length) return null;
  return (
    <section className="r-card sc-sim">
      <button className="sc-sim-h" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Sparkles size={18} />
        <span>
          <b>模拟一个事件</b>
          <small>演示环境专用：没有真设备时，假装设备报了一次</small>
        </span>
        <ChevronRight size={16} className={open ? 'sc-rot' : ''} />
      </button>
      <div className={`ap-acc${open ? ' is-open' : ''}`} inert={!open}>
        <div className="ap-acc-in">
          <div className="sc-sim-list">
            {devices.map((d) => (
              <div key={d.id} className="sc-sim-dev">
                <span>{d.name || d.kind_name}</span>
                <div>
                  {d.events.map((k) => (
                    <Button
                      key={k.kind}
                      kind="ghost"
                      loading={busy === `${d.id}:${k.kind}`}
                      disabled={!!busy}
                      onClick={() => fire(d, k.kind)}
                    >
                      {k.name}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * 家庭安防首页（A3-61、A4-57）：顶上布防撤防大开关，下面设备一排、最近事件。只收设备的事件和截图，不看实时画面。
 */
export default function Home() {
  const toast = useToast();
  const navigate = useNavigate();
  const [data, reload, error] = useLoad(getHome, []);
  const [busy, setBusy] = useState(false);

  if (error && !data) {
    return (
      <div className="r-page sc">
        <NavBar title="家庭安防" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="r-page sc">
        <NavBar title="家庭安防" />
        <HomeSkeleton />
      </div>
    );
  }

  const armed = data.arm.armed;
  const toggle = () => {
    setBusy(true);
    setArm(!armed).then(
      () => {
        setBusy(false);
        navigator.vibrate?.(12);
        toast(armed ? '已撤防：门口有人、开门这类只记不推，燃气烟感照常报警' : '已布防：有动静马上告诉你');
        reload();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page sc">
      <NavBar title="家庭安防" right={<Link to={`${BASE}/devices`}>设备</Link>} />
      <div className="r-scroll sc-scroll">
        <section className={`sc-hero sc-in${armed ? ' armed' : ''}`}>
          <span className="sc-hero-ic">
            <Emoji e={armed ? '🛡️' : '🏠'} size={34} />
          </span>
          <b>{armed ? '外出布防中' : '在家 · 已撤防'}</b>
          <small>
            {armed
              ? '门口有人停留、门被打开都会马上推给全家'
              : '门口有人、开门只记录不推送；燃气、烟感不管怎样都会报警'}
          </small>
          <button className="sc-arm" onClick={toggle} disabled={busy} aria-pressed={armed}>
            {busy ? '正在切换…' : armed ? '我回家了，撤防' : '我要出门，布防'}
          </button>
          {data.arm.changed_by && (
            <em>
              {data.arm.changed_by} {data.arm.changed_at ? ago(data.arm.changed_at) : ''}改的
            </em>
          )}
        </section>

        {data.pending > 0 && (
          <Link to={`${BASE}/events`} className={`r-card sc-alert sc-in${data.pending_danger ? ' danger' : ''}`}>
            <Emoji e="⚠️" size={21} />
            <span>
              {data.pending} 条事件还没处理{data.pending_danger ? `，其中 ${data.pending_danger} 条紧急` : ''}
            </span>
            <ChevronRight size={16} />
          </Link>
        )}

        <h2 className="r-sec-title">我的设备</h2>
        {data.devices.length ? (
          <div className="sc-devs sc-in">
            {data.devices.map((d) => (
              <Link key={d.id} to={`${BASE}/devices`} className="sc-dev">
                <DeviceIcon kind={d.kind} size={44} />
                <b>{d.name || d.kind_name}</b>
                <small>{d.kind_name}</small>
              </Link>
            ))}
            <Link to={`${BASE}/devices?add=1`} className="sc-dev add">
              <i className="sc-dev-ic add">
                <Plus size={22} />
              </i>
              <b>添加</b>
              <small>输入设备编号</small>
            </Link>
          </div>
        ) : (
          <div className="r-card sc-empty sc-in">
            <Emoji e="🛡️" size={38} />
            <b>还没有绑定设备</b>
            <small>门口摄像头、燃气报警器、烟感、门磁，输入设备背面的编号就能绑上</small>
            <Button onClick={() => navigate(`${BASE}/devices?add=1`)}>绑定设备</Button>
          </div>
        )}

        {data.simulate && <Simulator devices={data.devices} onDone={(e) => navigate(`${BASE}/events/${e.id}`)} />}

        <h2 className="r-sec-title sc-sec">
          最近事件
          {data.recent.length > 0 && <Link to={`${BASE}/events`}>全部</Link>}
        </h2>
        {data.recent.length ? (
          <ul className="r-card sc-evs sc-in">
            {data.recent.map((e) => (
              <EventRow key={e.id} e={e} />
            ))}
          </ul>
        ) : (
          <p className="sc-tip">还没有事件。设备报了什么，会按时间排在这里。</p>
        )}

        <p className="sc-privacy">
          <Emoji e="🔒" size={15} className="sc-privacy-ic" />{' '}
          视频不出家门：只收设备识别出的事件和一张截图，不看实时画面、不录像；截图保存 30 天。
        </p>
      </div>
    </div>
  );
}

/** 安防首页：布防大卡（盾牌圈、状态、两行说明、开关按钮、谁改的）、设备四格加「添加」、模拟事件卡、最近事件三行（图标、事件名+标签、设备时间、截图） */
function HomeSkeleton() {
  return (
    <Skeleton className="r-scroll sc-scroll">
      <section className="sc-hero sc-sk-hero">
        <Sk w={64} h={64} r="50%" />
        <Sk w={120} h={19} r={6} style={{ marginTop: 2 }} />
        <SkText
          widths={['86%', '62%']}
          size={14}
          gap={9}
          style={{ width: '100%', alignItems: 'center', marginTop: 2 }}
        />
        <Sk w={168} h={44} r={22} style={{ marginTop: 8 }} />
        <Sk w={110} h={12} />
      </section>
      <h2 className="r-sec-title">我的设备</h2>
      <div className="sc-devs">
        {['60%', '56%', '64%', '68%', '52%'].map((w) => (
          <div key={w} className="sc-dev">
            <Sk w={44} h={44} r={14} />
            <Sk w={w} h={15} r={5} style={{ marginTop: 2 }} />
            <Sk w="70%" h={11} />
          </div>
        ))}
      </div>
      <section className="r-card sc-sim sc-sk-row">
        <Sk w={18} h={18} r={5} />
        <span>
          <Sk w="36%" h={17} r={6} />
          <Sk w="80%" h={12} style={{ marginTop: 6 }} />
        </span>
      </section>
      <h2 className="r-sec-title">最近事件</h2>
      <ul className="r-card sc-evs">
        {['44%', '36%', '50%'].map((w, i) => (
          <li key={w}>
            <div className="sc-ev">
              <Sk w={38} h={38} r={12} />
              <span className="sc-ev-t">
                <Sk w={w} h={17} r={6} style={{ margin: '2px 0' }} />
                <Sk w="58%" h={12} style={{ marginTop: 4 }} />
              </span>
              {i < 2 && <Sk w={64} h={40} r={8} />}
            </div>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
