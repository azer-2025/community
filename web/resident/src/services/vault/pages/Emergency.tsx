import { AlertOctagon, Clock, DoorOpen, HeartPulse, PhoneCall, Pill as PillIcon, ShieldOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { ErrorState, Pill, Sk, Skeleton } from '../../../components';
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

/**
 * FE-24 / FE-25：短期只读现场急救页（/r/s/vault/emergency/:token）。
 * 免登录高对比度大字单页，专为现场值班员与 120 医护设计；结案或满 2h 返回 410 即时销毁，页面隐藏/卸载主动清零内存。
 */
export default function EmergencyPage() {
  const { token = '' } = useParams();
  const [card, setCard] = useState<EmergencyReadonlyCard | null>(null);
  const [statusErr, setStatusErr] = useState<{ code: number; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [remainSec, setRemainSec] = useState(0);

  const fetchCard = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setCard(null);
        setStatusErr({ code: 410, message: '应急调阅链接无效或已销毁' });
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await getEmergencyCardByToken(token, signal);
        if (signal?.aborted) return;
        setCard(res);
        setRemainSec(res.remaining_seconds);
        setStatusErr(null);
      } catch (err) {
        if (signal?.aborted) return;
        setCard(null);
        if (err instanceof ApiError) {
          setStatusErr({ code: err.status, message: err.message });
        } else {
          setStatusErr({ code: 0, message: '网络暂不可用，请检查连接后重试' });
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token],
  );

  // 初次加载与组件卸载时主动清空敏感医疗状态（FE-25）
  useEffect(() => {
    const ctrl = new AbortController();
    void fetchCard(ctrl.signal);
    return () => {
      ctrl.abort();
      setCard(null);
    };
  }, [fetchCard]);

  // 页面切后台隐藏时立即擦除内存中的急救明文；重新切回前台时强制向服务端重验是否已结案销毁（FE-25）
  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        setCard(null);
      } else {
        void fetchCard();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, [fetchCard]);

  // 倒计时归零自动触发重验并转入 410 销毁态
  useEffect(() => {
    if (!card) return;
    const timer = window.setInterval(() => {
      setRemainSec((prev) => {
        if (prev <= 1) {
          void fetchCard();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [card, fetchCard]);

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
          {loading ? (
            <EmergencySkeleton />
          ) : statusErr?.code === 410 || statusErr?.code === 404 ? (
            <section className="vault-card vault-destroyed-view" role="alert">
              <div className="vault-destroyed-icon gone">
                <ShieldOff size={34} aria-hidden="true" />
              </div>
              <h2>应急急救摘要已自动销毁</h2>
              <p>{statusErr.message || '关联呼救告警已结案或已超过 2 小时有效期，现场敏感医疗资料已清除。'}</p>
              <small>零残留保护已生效 · 本页面不缓存任何急救明文。若现场仍有危急情况请立即拨打 120。</small>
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
              <a className="r-btn danger block" href="tel:120">
                <PhoneCall size={19} aria-hidden="true" /> 紧急拨打 120
              </a>
            </section>
          ) : statusErr ? (
            <ErrorState message={statusErr.message} onRetry={() => void fetchCard()} />
          ) : card ? (
            <>
              {/* 顶部红底白字置顶：严重药物与物质过敏 */}
              <section className="vault-emg-allergy" aria-label="严重药物过敏警示">
                <div className="vault-emg-allergy-label">
                  <AlertOctagon size={20} aria-hidden="true" />
                  <span>严重药物 / 物质过敏（给药前必核）</span>
                </div>
                <strong className="vault-emg-allergy-val">
                  {card.allergies.length > 0
                    ? `禁用 / 过敏：${card.allergies.join('、')}`
                    : card.no_known_allergy
                      ? '本人登记无已知药物过敏（仍请当面核实）'
                      : '暂未登记过敏史（给药前务必核实）'}
                </strong>
              </section>

              {/* 患者住址与血型大字栏 */}
              <section className="vault-emg-vitals">
                <div className="vault-vital-box">
                  <small>救助对象 · {card.alert_kind_name}</small>
                  <b>{card.patient_name}</b>
                  {card.house_label && <span>{card.house_label}</span>}
                </div>
                <div className="vault-vital-box blood">
                  <small>登记血型</small>
                  <b>{card.blood_type || '暂不清楚'}</b>
                  <span>以医院交叉配血为准</span>
                </div>
              </section>

              {/* 正在服用的药物表格 */}
              <section className="vault-card vault-emg-sec">
                <div className="vault-title-icon">
                  <PillIcon size={20} aria-hidden="true" />
                  <h3>正在服用的药物清单</h3>
                </div>
                {card.active_medications.length > 0 ? (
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
                          <td>{m.frequency || '按医嘱'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>未挂接或暂无登记在服药物。</p>
                )}
                {card.emergency_med_location && (
                  <div className="vault-med-loc">
                    <strong>常用急救药位置：</strong>
                    <span>{card.emergency_med_location}</span>
                  </div>
                )}
              </section>

              {/* 重要基础病与体内植入物 */}
              <section className="vault-card vault-emg-sec">
                <div className="vault-title-icon">
                  <HeartPulse size={20} aria-hidden="true" />
                  <h3>体内植入物与重要基础病</h3>
                </div>
                {card.implants.length === 0 && card.conditions.length === 0 ? (
                  <p>暂无登记的植入物或基础病记录。</p>
                ) : (
                  <div className="vault-chip-row">
                    {card.implants.map((imp) => (
                      <Pill key={imp} tone="red">
                        植入物：{imp}
                      </Pill>
                    ))}
                    {card.conditions.map((cond) => (
                      <Pill key={cond} tone="orange">
                        {cond}
                      </Pill>
                    ))}
                  </div>
                )}
              </section>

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
