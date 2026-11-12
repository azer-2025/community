import { useState } from 'react';
import { api } from '../../api/client';
import { Badge, Empty, Loading, Modal, PageHead, Segmented, type Tone, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './opc.css';

/** 后端 backend/app/routers/opc.py 的后台接口（D-124） */
const BASE = '/api/opc/admin';

interface AdminStudio {
  id: number;
  name: string;
  field_name: string;
  intro: string;
  services: { name: string; price: string }[];
  tags: string[];
  owner: { nickname: string; where: string };
  done: number;
  days: number;
  status: 'pending' | 'approved' | 'rejected';
  status_name: string;
  reject_reason: string;
  updated_at: string;
  resident: { name: string; house: string };
}
interface AdminBooking {
  id: number;
  space: { name: string; kind_name: string };
  day: string;
  slot_name: string;
  time: string;
  created_at: string;
  resident: { name: string; house: string; nickname: string };
}
interface AdminEvent {
  id: number;
  title: string;
  kind_name: string;
  starts_at: string;
  place: string;
  host: string;
  capacity: number;
  signed: number;
  signups: { name: string; house: string; at: string }[];
}

const STATUS_TONE: Record<AdminStudio['status'], Tone> = { pending: 'orange', approved: 'green', rejected: 'red' };
type Tab = 'studios' | 'bookings' | 'events';

/**
 * 社区OPC（D-124）：居民端「社区OPC」的后台。入驻审核（通过就展示；不通过写原因，居民收到站内信）、
 * 共享空间预约（前台按这个留位）、活动报名名单。物业客服、物业管家做社区运营，平台管理员都能用。
 */
export default function Opc() {
  const [tab, setTab] = useState<Tab>('studios');
  return (
    <div className="page">
      <PageHead title="社区OPC" sub="一人公司主理人的入驻审核、共享空间预约、活动报名" />
      <div className="op-tabs">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'studios', label: '入驻审核' },
            { value: 'bookings', label: '工位预约' },
            { value: 'events', label: '活动报名' },
          ]}
        />
      </div>
      {tab === 'studios' && <Studios />}
      {tab === 'bookings' && <Bookings />}
      {tab === 'events' && <Events />}
    </div>
  );
}

function Studios() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => api<AdminStudio[]>(`${BASE}/studios`), []);
  const [rejecting, setRejecting] = useState<AdminStudio | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(0);

  const review = async (s: AdminStudio, approve: boolean, why = '') => {
    setBusy(s.id);
    try {
      await api(`${BASE}/studios/${s.id}/review`, { method: 'POST', json: { approve, reason: why } });
      toast(approve ? `「${s.name}」已入驻，居民收到了消息` : '已退回，居民收到了原因');
      setRejecting(null);
      setReason('');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(0);
  };

  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>还没有居民申请入驻</Empty>;
  const pending = data.filter((s) => s.status === 'pending').length;
  return (
    <>
      <p className="op-count">
        共 {data.length} 家，<b>{pending}</b> 家待审核
      </p>
      <div className="op-grid">
        {data.map((s) => (
          <article key={s.id} className={`card op-studio-a st-${s.status}`}>
            <header>
              <h3>{s.name}</h3>
              <Badge tone={STATUS_TONE[s.status]} dot>
                {s.status_name}
              </Badge>
            </header>
            <div className="op-meta">
              <Badge tone="blue">{s.field_name}</Badge>
              <span>
                {s.resident.name} · {s.resident.house}（昵称 {s.owner.nickname}）
              </span>
            </div>
            <p className="op-intro-a">{s.intro}</p>
            <ul className="op-svcs-a">
              {s.services.map((v) => (
                <li key={v.name}>
                  <span>{v.name}</span>
                  <b>{v.price || '面议'}</b>
                </li>
              ))}
            </ul>
            {s.tags.length > 0 && <div className="op-tags-a">{s.tags.map((t) => `#${t}`).join('  ')}</div>}
            {s.status === 'rejected' && <p className="op-reason">退回原因：{s.reject_reason}</p>}
            <footer>
              <small>
                {s.status === 'approved'
                  ? `入驻 ${s.days} 天 · 完成需求 ${s.done} 条`
                  : `提交于 ${fmtTime(s.updated_at)}`}
              </small>
              {s.status === 'pending' && (
                <span className="op-acts">
                  <button className="btn" disabled={busy === s.id} onClick={() => setRejecting(s)}>
                    退回
                  </button>
                  <button className="btn primary" disabled={busy === s.id} onClick={() => review(s, true)}>
                    通过
                  </button>
                </span>
              )}
            </footer>
          </article>
        ))}
      </div>
      {rejecting && (
        <Modal
          title={`退回「${rejecting.name}」`}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRejecting(null)}>
                取消
              </button>
              <button
                className="btn danger"
                disabled={!reason.trim() || busy === rejecting.id}
                onClick={() => review(rejecting, false, reason)}
              >
                退回
              </button>
            </>
          }
        >
          <p className="op-modal-tip">写清楚哪里要改，居民会在站内信里看到，改好可以再提交。</p>
          <textarea
            className="input op-reason-in"
            rows={4}
            maxLength={100}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="比如：简介写得太简单，补上从业经历和收费标准"
          />
        </Modal>
      )}
    </>
  );
}

function Bookings() {
  const [data, , error] = useLoad(() => api<AdminBooking[]>(`${BASE}/bookings`), []);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>最近 7 天没有预约</Empty>;
  return (
    <div className="card op-table-card">
      <table className="table">
        <thead>
          <tr>
            <th>日期</th>
            <th>时段</th>
            <th>空间</th>
            <th>居民</th>
            <th>约的时间</th>
          </tr>
        </thead>
        <tbody>
          {data.map((b) => (
            <tr key={b.id}>
              <td>{b.day}</td>
              <td>
                {b.slot_name} <small className="op-dim">{b.time}</small>
              </td>
              <td>
                {b.space.name} <small className="op-dim">{b.space.kind_name}</small>
              </td>
              <td>
                {b.resident.name} <small className="op-dim">{b.resident.house}</small>
              </td>
              <td className="op-dim">{fmtTime(b.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Events() {
  const [data, , error] = useLoad(() => api<AdminEvent[]>(`${BASE}/events`), []);
  const [open, setOpen] = useState<number | null>(null);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>最近没有活动</Empty>;
  return (
    <div className="op-events-a">
      {data.map((e) => (
        <article key={e.id} className="card op-event-a">
          <header>
            <Badge tone="purple">{e.kind_name}</Badge>
            <h3>{e.title}</h3>
            <span className="op-dim">
              {fmtTime(e.starts_at)} · {e.place} · {e.host}
            </span>
          </header>
          <div className="op-bar-a">
            <i style={{ width: `${Math.min(100, (e.signed / e.capacity) * 100)}%` }} />
          </div>
          <footer>
            <span>
              已报 <b>{e.signed}</b> / {e.capacity}
            </span>
            {e.signups.length > 0 && (
              <button className="btn" onClick={() => setOpen(open === e.id ? null : e.id)}>
                {open === e.id ? '收起名单' : '看名单'}
              </button>
            )}
          </footer>
          {open === e.id && (
            <ol className="op-signups">
              {e.signups.map((s) => (
                <li key={`${s.name}${s.at}`}>
                  <span>{s.name}</span>
                  <span className="op-dim">{s.house}</span>
                  <span className="op-dim">{fmtTime(s.at)}</span>
                </li>
              ))}
            </ol>
          )}
        </article>
      ))}
    </div>
  );
}
