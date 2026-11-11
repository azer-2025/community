import { useState } from 'react';
import { api } from '../../api/client';
import {
  Badge,
  Empty,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  Stat,
  type Tone,
  useLoad,
  useToast,
} from '../../components';
import { fmtTime } from '../../format';
import './life-orders.css';

const BASE = '/api/life/property';
const STATUS_TONE: Record<string, Tone> = {
  待付款: 'gray',
  待接单: 'orange',
  已接单: 'blue',
  上门中: 'blue',
  已完成: 'green',
  已取消: 'gray',
};

interface Event {
  at: string;
  actor: string;
  action: string;
  note: string;
}
interface Order {
  no: string;
  service: string;
  resident: string;
  address: string;
  amount: number;
  pay: number;
  discount: number;
  status_text: string;
  resident_status: string;
  provider: string | null;
  appointment_at: string;
  created_at: string;
  overdue: boolean;
  rating: number | null;
  comment: string;
  cancel_reason: string;
  complaint: { status: string; status_text: string } | null;
  pay_info: { paid: number; refund_due: number; refunded: number; refund_note: string } | null;
  from_app?: boolean;
  events?: Event[];
}
interface Ticket {
  id: number;
  no: string;
  type: string;
  channel: string;
  priority: string;
  status: string;
  status_text: string;
  target_text: string;
  resident: string;
  content: string;
  order_no: string | null;
  service: string | null;
  result: string;
  created_at: string;
  due_at: string;
  can_reply: boolean;
  events: Event[];
}
interface Splits {
  period: string;
  count: number;
  total: { gross: number; pay: number; provider_amount: number; property_amount: number; platform_amount: number };
  items: {
    order_no: string;
    service: string;
    provider: string;
    kind_text: string;
    at: string;
    gross: number;
    pay: number;
    provider_amount: number;
    property_amount: number;
    platform_amount: number;
  }[];
}

const money = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(n).toFixed(2).replace(/\.00$/, '')}`;

/**
 * 生活服务订单（B4-36、B5-41、B4-35，D-216）：订单、派单、投诉、分润都在运营平台（D-115），这里转调运营平台，只看本社区。
 * 物业能看订单进度和处理经过；客服转给物业的投诉在这里写处理结果，回到运营平台由客服回访办结。
 */
export default function LifeOrders() {
  const [tab, setTab] = useState<'orders' | 'tickets' | 'splits'>('orders');
  const [tickets, reloadTickets] = useLoad(() => api<{ todo: number; items: Ticket[] }>(`${BASE}/tickets`), []);
  return (
    <div className="page">
      <PageHead
        title="生活服务订单"
        sub="居民在居民端约的付费上门服务。派单、履约、分润在运营平台；物业在这里看进度、处理转给物业的投诉"
      />
      <div className="lo-tabs">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'orders', label: '订单' },
            { value: 'tickets', label: tickets?.todo ? `投诉 · ${tickets.todo} 待处理` : '投诉' },
            { value: 'splits', label: '分润记录' },
          ]}
        />
      </div>
      {tab === 'orders' ? <Orders /> : tab === 'tickets' ? <Tickets onChanged={reloadTickets} /> : <SplitTable />}
    </div>
  );
}

function Orders() {
  const [status, setStatus] = useState('');
  const [appOnly, setAppOnly] = useState(false);
  const [open, setOpen] = useState('');
  const [data, , error] = useLoad(
    () =>
      api<{ statuses: string[]; counts: Record<string, number>; items: Order[] }>(
        `${BASE}/orders?${new URLSearchParams({ status, app_only: String(appOnly) })}`,
      ),
    [status, appOnly],
  );
  return (
    <div className="card">
      <div className="card-head lo-head">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: '全部' },
            ...(data?.statuses ?? []).map((s) => ({ value: s, label: `${s} ${data?.counts[s] ?? 0}` })),
          ]}
        />
        <label className="lo-check">
          <input type="checkbox" checked={appOnly} onChange={(e) => setAppOnly(e.target.checked)} />
          只看居民端下的
        </label>
      </div>
      {error ? (
        <Empty>订单没有加载出来：{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : data.items.length === 0 ? (
        <Empty>没有这个状态的订单</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>服务</th>
              <th>居民</th>
              <th>上门时间</th>
              <th>服务商</th>
              <th>实付</th>
              <th>状态</th>
              <th className="r">操作</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((o) => (
              <tr key={o.no}>
                <td>
                  <strong>{o.service}</strong>
                  <div className="muted small mono">{o.no}</div>
                </td>
                <td>
                  {o.resident}
                  <div className="muted small">{o.address}</div>
                </td>
                <td className="small">{fmtTime(o.appointment_at)}</td>
                <td>{o.provider ?? <span className="muted">派单中</span>}</td>
                <td>
                  {money(o.pay)}
                  {o.pay_info && o.pay_info.refund_due > 0 && (
                    <div className="muted small">退 {money(o.pay_info.refund_due)}</div>
                  )}
                </td>
                <td>
                  <Badge tone={STATUS_TONE[o.resident_status] ?? 'gray'} dot>
                    {o.status_text}
                  </Badge>
                  {o.overdue && <div className="lo-late small">已超时</div>}
                  {o.complaint && <div className="muted small">投诉：{o.complaint.status_text}</div>}
                </td>
                <td className="r">
                  <button className="btn sm" onClick={() => setOpen(o.no)}>
                    详情
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Presence>{open && <OrderDialog no={open} onClose={() => setOpen('')} />}</Presence>
    </div>
  );
}

function OrderDialog({ no, onClose }: { no: string; onClose: () => void }) {
  const [o, , error] = useLoad(() => api<Order>(`${BASE}/orders/${no}`), [no]);
  return (
    <Modal title={`订单 ${no}`} onClose={onClose} width={620}>
      {error ? (
        <Empty>{error}</Empty>
      ) : !o ? (
        <Loading />
      ) : (
        <>
          <div className="lo-kv">
            <span>服务</span>
            <b>{o.service}</b>
            <span>居民</span>
            <b>
              {o.resident} · {o.address}
              {o.from_app && <em className="lo-app">居民端下单</em>}
            </b>
            <span>上门</span>
            <b>{fmtTime(o.appointment_at)}</b>
            <span>金额</span>
            <b>
              标价 {money(o.amount)}，实付 {money(o.pay)}
              {o.pay_info &&
                o.pay_info.refund_due > 0 &&
                `，应退 ${money(o.pay_info.refund_due)}（${o.pay_info.refund_note}）`}
            </b>
            {o.comment && (
              <>
                <span>评价</span>
                <b>
                  {o.rating} 星 · {o.comment}
                </b>
              </>
            )}
          </div>
          <Timeline events={o.events ?? []} />
        </>
      )}
    </Modal>
  );
}

function Timeline({ events }: { events: Event[] }) {
  return (
    <ol className="lo-tl">
      {events.map((e) => (
        <li key={`${e.at}${e.action}${e.note}`}>
          <b>{e.action}</b>
          <span className="muted small">
            {fmtTime(e.at)} · {e.actor}
          </span>
          {e.note && <p className="small">{e.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function Tickets({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => api<{ todo: number; items: Ticket[] }>(`${BASE}/tickets`), []);
  const [replying, setReplying] = useState<Ticket | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!replying) return;
    setBusy(true);
    try {
      await api(`${BASE}/tickets/${replying.id}/reply`, { method: 'POST', json: { result: text.trim() } });
      toast('处理结果已回给运营平台，客服回访后办结');
      setReplying(null);
      setText('');
      reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      {error ? (
        <Empty>投诉没有加载出来：{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : data.items.length === 0 ? (
        <Empty>本社区还没有生活服务相关的投诉</Empty>
      ) : (
        <div className="lo-tickets">
          {data.items.map((t) => (
            <div key={t.id} className={`lo-ticket${t.can_reply ? ' todo' : ''}`}>
              <div className="lo-ticket-h">
                <strong>{t.no}</strong>
                <Badge tone={t.can_reply ? 'orange' : t.status === 'closed' ? 'green' : 'blue'} dot>
                  {t.can_reply ? '待物业处理' : t.status_text}
                </Badge>
                <span className="muted small">
                  {t.type} · {t.channel} · 转{t.target_text} · {fmtTime(t.created_at)}
                </span>
                {t.can_reply && (
                  <button className="btn sm primary" onClick={() => setReplying(t)}>
                    写处理结果
                  </button>
                )}
              </div>
              <p>
                {t.resident}：{t.content}
              </p>
              {t.order_no && (
                <p className="muted small">
                  订单 {t.order_no} · {t.service}
                </p>
              )}
              {t.result && <p className="lo-result small">处理结果：{t.result}</p>}
            </div>
          ))}
        </div>
      )}
      <Presence>
        {replying && (
          <Modal
            title={`处理投诉 ${replying.no}`}
            onClose={() => setReplying(null)}
            footer={
              <>
                <button className="btn" onClick={() => setReplying(null)}>
                  取消
                </button>
                <button className="btn primary" disabled={!text.trim() || busy} onClick={submit}>
                  提交
                </button>
              </>
            }
          >
            <p className="small">{replying.content}</p>
            <textarea
              className="input lo-text"
              rows={4}
              maxLength={500}
              placeholder="写清楚物业做了什么，客服会照这个回访居民"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Timeline events={replying.events} />
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function SplitTable() {
  const [data, , error] = useLoad(() => api<Splits>(`${BASE}/splits`), []);
  if (error) return <Empty>分润记录没有加载出来：{error}</Empty>;
  if (!data) return <Loading />;
  return (
    <>
      <div className="lo-stats">
        <Stat label={`${data.period} 完成单数`} value={String(data.count)} />
        <Stat label="服务流水（标价）" value={money(data.total.gross)} />
        <Stat label="物业应得（5%）" value={money(data.total.property_amount)} />
        <Stat label="服务商应得" value={money(data.total.provider_amount)} />
      </div>
      <div className="card">
        <p className="muted small lo-note">每单只记录、不结算；月度分润单、对账、付款在运营平台「分润与结算」。</p>
        <table className="table">
          <thead>
            <tr>
              <th>订单</th>
              <th>服务商</th>
              <th>类型</th>
              <th className="r">标价</th>
              <th className="r">实付</th>
              <th className="r">服务商</th>
              <th className="r">物业</th>
              <th className="r">平台</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((s) => (
              <tr key={s.order_no + s.kind_text}>
                <td>
                  {s.service}
                  <div className="muted small mono">
                    {s.order_no} · {fmtTime(s.at)}
                  </div>
                </td>
                <td>{s.provider}</td>
                <td>{s.kind_text}</td>
                <td className="r">{money(s.gross)}</td>
                <td className="r">{money(s.pay)}</td>
                <td className="r">{money(s.provider_amount)}</td>
                <td className="r">{money(s.property_amount)}</td>
                <td className="r">{money(s.platform_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
