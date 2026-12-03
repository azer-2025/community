import { Check, MapPin, Phone, Siren, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Alert } from '../../api/alerts';
import { api } from '../../api/client';
import {
  Badge,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  useLoad,
  useToast,
} from '../../components';
import { ago, fmtClock, fmtTime } from '../../format';
import { useSession } from '../../session';
import CareDuty from './CareDuty';
import './alerts.css';

const STATUS_TONE: Record<string, 'red' | 'orange' | 'purple' | 'green'> = {
  open: 'red',
  notified: 'orange',
  escalated: 'purple',
  handled: 'green',
};

export default function Alerts() {
  const { me } = useSession();
  return me.username === 'care-demo-duty' ? <CareDuty /> : <LiveAlerts />;
}

function LiveAlerts() {
  const { meta, me } = useSession();
  const toast = useToast();
  const [scope, setScope] = useState<'active' | 'handled'>('active');
  const [list, reload] = useLoad(() => api<Alert[]>(`/api/alerts?scope=${scope}`), [scope]);
  const [handling, setHandling] = useState<Alert | null>(null);
  const [dev, setDev] = useState(false);
  const [openingCard, setOpeningCard] = useState<number | null>(null);

  useEffect(() => {
    api<{ dev_mode: boolean }>('/api/health').then((h) => setDev(h.dev_mode));
  }, []);
  // 告警页本身每 5 秒刷新一次列表（侧栏的全局轮询负责响铃）
  useEffect(() => {
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [reload]);

  const simulate = async () => {
    await api('/api/dev/sos', { method: 'POST', json: {} });
    toast('已模拟一次呼救');
    setScope('active');
    reload();
  };

  const openEmergencyCard = async (alert: Alert) => {
    setOpeningCard(alert.id);
    try {
      const { url } = await api<{ url: string }>(`/api/vault/emergency/duty/${alert.id}`, {
        method: 'POST',
        cache: 'no-store',
      });
      window.location.assign(`/r${url}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '暂时无法打开急救卡');
    } finally {
      setOpeningCard(null);
    }
  };

  return (
    <div className="page">
      <PageHead
        title="值班告警"
        sub="呼救 → 立即通知家属 → 30 秒未确认升级值班 → 自动生成特急工单"
        actions={
          dev && (
            <button className="btn" onClick={simulate}>
              <Zap size={15} />
              模拟呼救
            </button>
          )
        }
      />
      <div className="toolbar">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'active', label: '待处置' },
            { value: 'handled', label: '处置记录' },
          ]}
        />
      </div>
      {!list ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <Empty>{scope === 'active' ? '当前没有待处置的告警，一切平安' : '暂无处置记录'}</Empty>
        </Card>
      ) : scope === 'active' ? (
        <div className="alert-grid">
          {list.map((a) => (
            <article key={a.id} className={`alert-card k-${a.kind}`}>
              <header>
                <span className="alert-ic">
                  <Siren size={18} />
                </span>
                <div>
                  <strong>{meta.alert_kind[a.kind]}</strong>
                  <span>
                    {fmtClock(a.created_at)} · {ago(a.created_at)}
                  </span>
                </div>
                <Badge tone={STATUS_TONE[a.status]} dot>
                  {meta.alert_status[a.status]}
                </Badge>
              </header>
              <div className="elder-line">
                <span className="avatar">{a.elder.name[0]}</span>
                <div>
                  <strong>
                    {a.elder.name}{' '}
                    <small>
                      {a.elder.age} 岁{a.elder.lives_alone ? ' · 独居' : ''}
                    </small>
                  </strong>
                  <span>
                    <MapPin size={12} /> {a.elder.house}
                  </span>
                </div>
              </div>
              {a.elder.health_note && <p className="health">健康备注：{a.elder.health_note}</p>}
              <ul className="contacts">
                {a.elder.contacts.map((c) => (
                  <li key={c.phone}>
                    <span>
                      {c.relation} · {c.name}
                    </span>
                    <a href={`tel:${c.phone}`}>
                      <Phone size={12} /> {c.phone}
                    </a>
                  </li>
                ))}
                {a.elder.phone && (
                  <li>
                    <span>老人本人</span>
                    <a href={`tel:${a.elder.phone}`}>
                      <Phone size={12} /> {a.elder.phone}
                    </a>
                  </li>
                )}
              </ul>
              <ol className="mini-tl">
                {a.events.map((e, i) => (
                  <li key={i}>
                    <span>{fmtClock(e.at)}</span>
                    {e.text}
                  </li>
                ))}
              </ol>
              {me.role === 'duty' && a.kind !== 'no_checkin' && (
                <button className="btn block" disabled={openingCard !== null} onClick={() => void openEmergencyCard(a)}>
                  {openingCard === a.id ? '正在核验调阅权限…' : '实名调阅急救卡'}
                </button>
              )}
              <button className="btn danger block" onClick={() => setHandling(a)}>
                <Check size={16} />
                确认已处置
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>老人</th>
                <th>处置结果</th>
                <th>响应</th>
                <th>处置人</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td className="nowrap">{fmtTime(a.created_at)}</td>
                  <td>
                    <Badge tone={a.kind === 'sos' ? 'red' : 'orange'}>{meta.alert_kind[a.kind]}</Badge>
                  </td>
                  <td>
                    <div>{a.elder.name}</div>
                    <span className="sub">{a.elder.house}</span>
                  </td>
                  <td>
                    {a.outcome}
                    {a.note && <span className="sub">{a.note}</span>}
                  </td>
                  <td className="nowrap">
                    {a.handled_at
                      ? `${Math.round((+new Date(a.handled_at) - +new Date(a.created_at)) / 1000)} 秒`
                      : '—'}
                  </td>
                  <td>{a.handled_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Presence>
        {handling && (
          <HandleDialog
            alert={handling}
            onClose={() => setHandling(null)}
            onDone={() => {
              setHandling(null);
              reload();
              toast('已记录处置结果');
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function HandleDialog({ alert, onClose, onDone }: { alert: Alert; onClose: () => void; onDone: () => void }) {
  const { meta } = useSession();
  const toast = useToast();
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const submit = async () => {
    try {
      await api(`/api/alerts/${alert.id}/handle`, { method: 'POST', json: { outcome, note } });
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`处置：${alert.elder.name}`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn danger" disabled={!outcome} onClick={submit}>
            确认已处置
          </button>
        </>
      }
    >
      <Field label="处置结果">
        <div className="chips">
          {meta.alert_outcomes.map((o) => (
            <button type="button" key={o} className={`chip${outcome === o ? ' on' : ''}`} onClick={() => setOutcome(o)}>
              {o}
            </button>
          ))}
        </div>
      </Field>
      <Field label="备注" hint={alert.ticket_id ? '确认后对应的特急工单会一并完成' : undefined}>
        <textarea
          className="input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="现场情况、联系了谁"
        />
      </Field>
    </Modal>
  );
}
