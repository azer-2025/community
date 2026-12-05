import { AlertOctagon, Clock, DoorOpen, HeartPulse, PhoneCall, Pill as PillIcon, ShieldOff } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { Button, ErrorState, Pill, Sk, Skeleton } from '../../../components';
import { dutySession, loginDutyStaff } from '../../elder/dutyApi';
import { type EmergencyReadonlyCard, getEmergencyCardByToken } from '../api';

function formatTimer(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function EmergencySkeleton() {
  return (
    <Skeleton>
      <div className="vault-emg-allergy vault-sk-emg">
        <Sk w="45%" h={16} r={6} />
        <Sk w="82%" h={26} r={8} />
      </div>
      <div className="vault-card vault-sk-stack">
        <Sk w="64%" h={22} r={8} />
        <Sk w="92%" h={18} r={6} />
        <Sk w="86%" h={18} r={6} />
      </div>
      <div className="vault-card vault-sk-stack">
        <Sk w="52%" h={20} r={8} />
        <Sk w="100%" h={48} r={12} />
      </div>
    </Skeleton>
  );
}

function DutyLogin({ onLogin }: { onLogin: (token: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError('');
    try {
      const { token } = await loginDutyStaff(
        String(fields.get('username') ?? ''),
        String(fields.get('password') ?? ''),
      );
      form.reset();
      onLogin(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : '值班登录失败，请重试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="vault-card" onSubmit={login}>
      <h2>当班值班员实名登录</h2>
      <label className="vault-field">
        值班账号
        <input name="username" autoComplete="username" required />
      </label>
      <label className="vault-field">
        密码
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" block loading={busy}>
        登录并核验本次调阅
      </Button>
    </form>
  );
}

export default function EmergencyPage() {
  const { token = '' } = useParams();
  return <EmergencyCard key={token} token={token} />;
}

function EmergencyCard({ token }: { token: string }) {
  const [card, setCard] = useState<EmergencyReadonlyCard | null>(null);
  const [statusErr, setStatusErr] = useState<{ code: number; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [remainSec, setRemainSec] = useState(0);
  const [staffToken, setStaffToken] = useState(() => dutySession.getToken());
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    if (!staffToken || !token) return;
    let request: AbortController | undefined;
    let expiresAt = 0;
    let expiryTimer: number | undefined;
    let active = true;
    const hideCard = () => {
      request?.abort();
      expiresAt = 0;
      window.clearTimeout(expiryTimer);
      setCard(null);
    };
    const showExpired = () => {
      hideCard();
      setLoading(false);
      setStatusErr({ code: 410, message: '两小时有效期已满' });
    };
    const fetchCard = async (initial: boolean) => {
      if (!active || document.visibilityState !== 'visible') return;
      if (request && !request.signal.aborted) return;
      const ctrl = new AbortController();
      request = ctrl;
      const startedAt = performance.now();
      if (initial) setLoading(true);
      const timeout = window.setTimeout(() => {
        if (request !== ctrl || ctrl.signal.aborted) return;
        hideCard();
        setLoading(false);
        setStatusErr({ code: 0, message: '连接超时，请检查网络后重试' });
      }, 5000);
      try {
        const res = await getEmergencyCardByToken(token, staffToken, ctrl.signal);
        if (ctrl.signal.aborted || document.visibilityState !== 'visible') return;
        const deadline = startedAt + res.remaining_milliseconds;
        expiresAt = expiresAt ? Math.min(expiresAt, deadline) : deadline;
        const left = expiresAt - performance.now();
        if (left <= 0) {
          showExpired();
          return;
        }
        window.clearTimeout(expiryTimer);
        expiryTimer = window.setTimeout(showExpired, left);
        setCard(res);
        setRemainSec(Math.ceil(left / 1000));
        setStatusErr(null);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        hideCard();
        setLoading(false);
        if (err instanceof ApiError) {
          setStatusErr({ code: err.status, message: err.message });
          if (err.status === 401) setStaffToken('');
        } else {
          setStatusErr({ code: 0, message: '网络暂不可用，请检查连接后重试' });
        }
      } finally {
        window.clearTimeout(timeout);
        if (request === ctrl) request = undefined;
        if (!ctrl.signal.aborted) setLoading(false);
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') void fetchCard(true);
      else hideCard();
    };
    retry.current = () => void fetchCard(true);
    void fetchCard(true);
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', hideCard);
    window.addEventListener('pageshow', onVisChange);
    const poll = window.setInterval(() => {
      if (expiresAt) void fetchCard(false);
    }, 5000);
    const tick = window.setInterval(() => {
      if (!expiresAt) return;
      setRemainSec(Math.max(0, Math.ceil((expiresAt - performance.now()) / 1000)));
    }, 1000);
    return () => {
      active = false;
      retry.current = () => {};
      request?.abort();
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', hideCard);
      window.removeEventListener('pageshow', onVisChange);
      window.clearInterval(poll);
      window.clearInterval(tick);
      window.clearTimeout(expiryTimer);
    };
  }, [token, staffToken]);

  return (
    <div className="r-page vault-page vault-emg-page ap-gray">
      <header className="vault-emg-topbar">
        <div>
          <span className="vault-emg-star">✱ 医疗急救卡</span>
          <strong>现场应急急救摘要</strong>
          <small>仅本次告警只读 · 不替代 120 现场医嘱</small>
        </div>
        {card && (
          <span className="vault-emg-timer" role="timer" aria-label="剩余有效时间">
            <Clock size={14} aria-hidden="true" /> {formatTimer(remainSec)}
          </span>
        )}
      </header>

      <div className="r-scroll">
        <div className="vault-wrap vault-emg-wrap">
          {!staffToken && token ? (
            <DutyLogin onLogin={setStaffToken} />
          ) : loading && token ? (
            <EmergencySkeleton />
          ) : !token || statusErr?.code === 410 || statusErr?.code === 404 ? (
            <section className="vault-card vault-destroyed-view" role="alert">
              <div className="vault-destroyed-icon gone">
                <ShieldOff size={34} aria-hidden="true" />
              </div>
              <h2>应急急救摘要已自动销毁</h2>
              <p>{statusErr?.message || '应急调阅链接已失效。'}</p>
              <a className="r-btn danger block" href="tel:120">
                <PhoneCall size={19} aria-hidden="true" /> 紧急拨打 120
              </a>
            </section>
          ) : statusErr?.code === 403 || statusErr?.code === 401 ? (
            <section className="vault-card vault-destroyed-view" role="alert">
              <div className="vault-destroyed-icon">
                <ShieldOff size={34} aria-hidden="true" />
              </div>
              <h2>无权查看该急救摘要</h2>
              <p>{statusErr.message || '仅限当班授权人员在告警有效期内查看，或家属已提前收回查看权限。'}</p>
              <Button kind="ghost" block onClick={() => setStaffToken('')}>
                切换值班账号
              </Button>
              <a className="r-btn danger block" href="tel:120">
                <PhoneCall size={19} aria-hidden="true" /> 紧急拨打 120
              </a>
            </section>
          ) : statusErr ? (
            <ErrorState message={statusErr.message} onRetry={() => retry.current()} />
          ) : card ? (
            <>
              {/* 顶部红底白字置顶：严重药物与物质过敏 */}
              {(card.allergies !== undefined || card.no_known_allergy !== undefined) && (
                <section className="vault-emg-allergy" aria-label="严重药物过敏警示">
                  <div className="vault-emg-allergy-label">
                    <AlertOctagon size={20} aria-hidden="true" />
                    <span>严重药物 / 物质过敏（给药前必核）</span>
                  </div>
                  <strong className="vault-emg-allergy-val">
                    {card.allergies?.length
                      ? `禁用 / 过敏：${card.allergies.join('、')}`
                      : card.no_known_allergy
                        ? '本人登记无已知药物过敏（仍请当面核实）'
                        : '请当面核实过敏史'}
                  </strong>
                </section>
              )}

              {/* 患者住址与血型大字栏 */}
              <section className="vault-emg-vitals">
                <div className="vault-vital-box">
                  <small>救助对象 · {card.alert_kind_name}</small>
                  <b>{card.patient_name}</b>
                  {card.house_label && <span>{card.house_label}</span>}
                </div>
                {card.blood_type !== undefined && (
                  <div className="vault-vital-box blood">
                    <small>登记血型</small>
                    <b>{card.blood_type || '暂不清楚'}</b>
                    <span>以医院交叉配血为准</span>
                  </div>
                )}
              </section>

              {/* 正在服用的药物表格 */}
              {(card.active_medications !== undefined || card.emergency_med_location) && (
                <section className="vault-card vault-emg-sec">
                  <div className="vault-title-icon">
                    <PillIcon size={20} aria-hidden="true" />
                    <h3>{card.active_medications !== undefined ? '正在服用的药物清单' : '急救药位置'}</h3>
                  </div>
                  {card.active_medications?.length ? (
                    <table className="vault-med-table">
                      <thead>
                        <tr>
                          <th scope="col">药品名称</th>
                          <th scope="col">规格/剂量</th>
                          <th scope="col">频次</th>
                        </tr>
                      </thead>
                      <tbody>
                        {card.active_medications.map((m) => (
                          <tr key={`${m.name}-${m.spec}`}>
                            <td>{m.name}</td>
                            <td>{m.spec || '—'}</td>
                            <td>{m.frequency || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : card.active_medications ? (
                    <p>暂无登记在服药物。</p>
                  ) : null}
                  {card.emergency_med_location && (
                    <div className="vault-med-loc">
                      <strong>常用急救药位置：</strong>
                      <span>{card.emergency_med_location}</span>
                    </div>
                  )}
                </section>
              )}

              {/* 重要基础病与体内植入物 */}
              {card.implants?.length || card.conditions?.length ? (
                <section className="vault-card vault-emg-sec">
                  <div className="vault-title-icon">
                    <HeartPulse size={20} aria-hidden="true" />
                    <h3>体内植入物与重要基础病</h3>
                  </div>
                  <div className="vault-chip-row">
                    {card.implants?.map((imp) => (
                      <Pill key={imp} tone="red">
                        植入物：{imp}
                      </Pill>
                    ))}
                    {card.conditions?.map((cond) => (
                      <Pill key={cond} tone="orange">
                        {cond}
                      </Pill>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* 应急入户指引 */}
              {card.entry_guide && (
                <section className="vault-card vault-emg-sec">
                  <div className="vault-title-icon">
                    <DoorOpen size={20} aria-hidden="true" />
                    <h3>应急入户指引</h3>
                  </div>
                  <p className="vault-entry-text">{card.entry_guide}</p>
                </section>
              )}

              {/* 直拨家属与 120 大按钮 */}
              <div className="vault-emg-calls">
                {card.emergency_contact?.phone && (
                  <a className="r-btn primary block" href={`tel:${card.emergency_contact.phone}`}>
                    <PhoneCall size={19} aria-hidden="true" /> 直拨家属：{card.emergency_contact.name || '紧急联系人'}
                    {card.emergency_contact.relation ? `（${card.emergency_contact.relation}）` : ''}
                  </a>
                )}
                <a className="r-btn danger block" href="tel:120">
                  <PhoneCall size={19} aria-hidden="true" /> 直拨 120 急救中心
                </a>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
