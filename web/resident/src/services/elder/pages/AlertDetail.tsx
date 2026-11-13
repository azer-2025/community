import { Check, Footprints, PhoneCall, ShieldAlert, UserX } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { ack, type AlertDetail as Detail, elderSafe, getAlert, tone, when, whenSec } from '../api';

/** 进行中的告警顶上倒计时：离升级值班还有几秒 */
function Countdown({ a }: { a: Detail }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  if (a.kind === 'no_checkin' || a.status === 'acked' || a.escalated_at) return null;
  const left = Math.max(0, Math.ceil((Date.parse(a.created_at) + a.escalate_seconds * 1000 - now) / 1000));
  return (
    <p className="eg-count">
      {left > 0 ? (
        <>
          <b>{left}</b> 秒内没人确认，自动通知物业值班上门
        </>
      ) : (
        '正在通知物业值班…'
      )}
    </p>
  );
}

/** 告警详情骨架：头卡（图标方块、老人·房屋、类型+状态胶囊、时间来源）+ 五步进度（圆点 + 标题 + 说明）+ 处理记录标题 + 三条记录（时间 + 两三行内容） */
function AlertDetailSkeleton() {
  return (
    <Skeleton>
      <section className="eg-ah">
        <Sk w={56} h={56} r={18} />
        <div className="eg-sk-col">
          <Sk w={130} h={13} />
          <span className="eg-sk-h2">
            <Sk w={88} h={22} r={8} />
            <Sk w={56} h={22} />
          </span>
          <Sk w={150} h={15} />
        </div>
      </section>
      <ol className="eg-steps">
        {[
          [72, 180],
          [96, 150],
          [88, 200],
          [80, 120],
          [72, 110],
        ].map(([t, s]) => (
          <li key={`${t}-${s}`}>
            <Sk w={28} h={28} />
            <div>
              <Sk w={t} h={17} />
              <Sk w={s} h={15} style={{ marginTop: 4 }} />
            </div>
          </li>
        ))}
      </ol>
      <div className="eg-sec">
        <Sk w={76} h={19} r={8} />
        <Sk w={30} h={15} />
      </div>
      <ul className="eg-log">
        {[
          ['96%', '24%'],
          ['94%', '88%', '30%'],
          ['92%', '56%'],
        ].map((w) => (
          <li key={w.join()}>
            <Sk w={64} h={15} style={{ marginTop: 4 }} />
            <SkText widths={w} size={15} gap={8} style={{ flex: 1, paddingTop: 4 }} />
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

/** 告警详情：大步骤（发起 → 通知家属 → 确认 / 升级 → 工单 → 处置结果）+ 完整处理记录；家属在这里确认。 */
export default function AlertDetail() {
  const id = Number(useParams().id);
  const toast = useToast();
  const [loaded, reload, error] = useLoad(() => getAlert(id), [id]);
  const [fresh, setFresh] = useState<Detail>();
  const a = fresh && fresh.id === id ? fresh : loaded;
  const [busy, setBusy] = useState('');
  // 进行中的每 3 秒刷新一次，升级、值班处置都能看到
  const active = !!a?.active;
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => {
      setFresh(undefined);
      reload();
    }, 3000);
    return () => clearInterval(t);
  }, [active, reload]);

  const run = (key: string, p: () => Promise<Detail>, msg: string) => {
    setBusy(key);
    p().then(
      (d) => {
        setBusy('');
        setFresh(d);
        toast(msg);
      },
      (e: Error) => {
        setBusy('');
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page eg-page">
      <NavBar title={a ? `${a.kind_name}告警` : '告警详情'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !a ? (
          <AlertDetailSkeleton />
        ) : (
          <>
            <section className={`eg-ah ${a.active ? 'live' : a.status}`}>
              <span className="eg-ah-ic">
                {a.kind === 'fall' ? (
                  <Footprints size={28} strokeWidth={1.8} />
                ) : a.kind === 'sos' ? (
                  <ShieldAlert size={28} strokeWidth={1.8} />
                ) : (
                  <UserX size={28} strokeWidth={1.8} />
                )}
              </span>
              <div>
                <small>
                  {a.elder.name} · {a.elder.house}
                </small>
                <h2>
                  {a.kind_name} <Pill tone={tone(a)}>{a.status_name}</Pill>
                </h2>
                <p>
                  {when(a.created_at)}
                  {a.source_name ? ` · ${a.source_name}` : ''}
                </p>
              </div>
            </section>
            {a.active && <Countdown a={a} />}

            {(a.can_ack || a.can_safe) && (
              <div className="eg-acts">
                {a.can_ack && (
                  <>
                    <Button
                      block
                      loading={busy === 'handle'}
                      onClick={() => run('handle', () => ack(id, 'handle'), '好的，记下您去处理了')}
                    >
                      我去处理
                    </Button>
                    <Button
                      block
                      kind="ghost"
                      loading={busy === 'know'}
                      onClick={() => run('know', () => ack(id, 'know'), '好的，记下您知道了')}
                    >
                      我知道了
                    </Button>
                  </>
                )}
                {a.can_false_alarm && (
                  <Button
                    block
                    kind="ghost"
                    loading={busy === 'false'}
                    onClick={() => run('false', () => ack(id, 'false_alarm'), '已解除，不会再通知物业')}
                  >
                    联系过了，是误报
                  </Button>
                )}
                {a.can_safe && (
                  <Button
                    block
                    loading={busy === 'safe'}
                    onClick={() => run('safe', () => elderSafe(id), '好的，没事就好')}
                  >
                    我没事
                  </Button>
                )}
                {a.can_ack && (
                  <a className="eg-call" href="tel:120">
                    <PhoneCall size={18} strokeWidth={2} />
                    情况危急请直接拨打 120
                  </a>
                )}
              </div>
            )}

            <ol className="eg-steps">
              {a.stages.map((s, i) => (
                <li key={s.key} className={`${s.done ? 'done' : ''} eg-in`} style={{ '--i': i } as CSSProperties}>
                  <span className="eg-step-n">{s.done ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
                  <div>
                    <b>
                      {s.title}
                      {s.at && <time>{when(s.at)}</time>}
                    </b>
                    <small>{s.text || (s.done ? '' : '还没到这一步')}</small>
                  </div>
                </li>
              ))}
            </ol>

            <div className="eg-sec">
              <h3>处理记录</h3>
              <span>{a.events.length} 条</span>
            </div>
            <ul className="eg-log">
              {a.events.map((ev, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 处理记录只追加不重排，同一秒可能有几条
                <li key={i}>
                  <time>{whenSec(ev.at)}</time>
                  <span>{ev.text}</span>
                </li>
              ))}
            </ul>
            <p className="eg-foot">全程由规则自动执行，不经过大模型。呼救服务不能代替 120。</p>
          </>
        )}
      </div>
    </div>
  );
}
