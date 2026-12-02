import { Check, ExternalLink, LockKeyhole, PhoneCall, ShieldOff } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { type AlertKind, ack, type AlertDetail as Detail, elderSafe, getAlert, tone, when, whenSec } from '../api';
import {
  type AlertEmergencyGrant,
  enableAlertEmergencyGrant,
  markAlertEmergencyClosed,
  queryAlertEmergencyGrant,
  revokeAlertEmergencyGrant,
} from '../vaultUnlockApi';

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
/** 告警头卡的大图标：跌倒、呼救、没报平安 */
const KIND_EMOJI: Record<AlertKind, string> = { fall: '🤕', sos: '🆘', no_checkin: '⏰' };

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

function formatGrantTimer(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** FE-23：呼救/跌倒激活告警下的「授权现场急救查看（Break-Glass）」操作卡 */
function BreakGlassCard({ alert }: { alert: Detail }) {
  const toast = useToast();
  const [grant, setGrant] = useState<AlertEmergencyGrant | null>(null);
  const [remain, setRemain] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!alert.active || alert.kind === 'no_checkin') {
      markAlertEmergencyClosed(alert.id);
      setGrant(null);
      return;
    }
    let alive = true;
    queryAlertEmergencyGrant(alert.id).then((res) => {
      if (!alive) return;
      setGrant(res);
      setRemain(res?.remaining_seconds ?? 0);
    });
    return () => {
      alive = false;
    };
  }, [alert.active, alert.id, alert.kind]);

  useEffect(() => {
    if (!grant) return;
    const t = window.setInterval(() => {
      setRemain((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [grant]);

  if (!alert.active || alert.kind === 'no_checkin') return null;

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await enableAlertEmergencyGrant(alert.id, alert.kind_name);
      setGrant(next);
      setRemain(next.remaining_seconds);
      toast('已开启现场急救卡限时查看权限');
    } catch (err) {
      toast(err instanceof Error ? err.message : '开启失败，请重试', 'err');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await revokeAlertEmergencyGrant(alert.id);
      setGrant(null);
      setRemain(0);
      toast('已提前收回现场急救查看权限');
    } catch (err) {
      toast(err instanceof Error ? err.message : '收回失败，请重试', 'err');
    } finally {
      setBusy(false);
    }
  };

  const routerPath = grant?.url.startsWith('/r/') ? grant.url.slice(2) : (grant?.url ?? '');

  return (
    <section className="eg-break-glass" aria-label="现场急救卡应急授权">
      <div className="eg-bg-head">
        <LockKeyhole size={20} aria-hidden="true" />
        <strong>现场急救卡应急授权</strong>
        {grant && remain > 0 && <Pill tone="orange">剩余 {formatGrantTimer(remain)}</Pill>}
      </div>

      {grant && remain > 0 ? (
        <>
          <p>
            已向当班响应人员与现场 120
            开放只读急救摘要（含严重过敏原、血型、在服药物与入户指引）。本告警结案或倒计时归零后自动熔断销毁。
          </p>
          <div className="eg-bg-btns">
            <Link className="r-btn primary block" to={routerPath}>
              <ExternalLink size={17} aria-hidden="true" /> 预览现场急救单页
            </Link>
            <Button kind="ghost" block loading={busy} onClick={() => void revoke()}>
              <ShieldOff size={17} aria-hidden="true" /> 提前收回查看权限
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            危急情况下可一键开启「最小急救卡」临时查看（最长 2 小时，告警解除即刻销毁），供到场值班员与 120
            医护核对过敏史与在服药物。
          </p>
          <Button kind="ghost" block loading={busy} onClick={() => void unlock()}>
            <LockKeyhole size={17} aria-hidden="true" /> 授权现场查看急救卡
          </Button>
        </>
      )}
    </section>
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
        if (!d.active) markAlertEmergencyClosed(d.id);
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
                <Emoji e={KIND_EMOJI[a.kind]} size={30} />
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

            <BreakGlassCard alert={a} />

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
