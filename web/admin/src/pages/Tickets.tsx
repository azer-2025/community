import { Bot, Plus, RefreshCw, Search, Siren, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { dueText, fmtTime } from '../format';
import { useSession } from '../session';
import type { Ticket, Worker } from '../types';
import { Badge, Empty, Field, Loading, Modal, PageHead, Presence, Segmented, useLoad, useToast } from '../ui';

const URG_TONE = { normal: 'gray', urgent: 'orange', critical: 'red' } as const;
const STATUS_TONE: Record<string, 'gray' | 'blue' | 'orange' | 'purple' | 'green'> = {
  pending: 'orange',
  assigned: 'blue',
  processing: 'purple',
  accepting: 'blue',
  done: 'green',
  closed: 'gray',
};

export function UrgencyBadge({ u }: { u: Ticket['urgency'] }) {
  const { meta } = useSession();
  return <Badge tone={URG_TONE[u]}>{meta.urgency[u]}</Badge>;
}

export function SourceIcon({ s }: { s: Ticket['source'] }) {
  const map = { ai: [Bot, 'AI 建单'], manual: [UserRound, '人工建单'], alarm: [Siren, '呼救生成'] } as const;
  const [Icon, label] = map[s];
  return (
    <span className={`src src-${s}`} title={label}>
      <Icon size={13} />
    </span>
  );
}

type Scope = 'open' | 'pending' | 'warning' | 'done' | 'all';
export interface HouseOption {
  id: number;
  label: string;
  residents: { id: number; name: string; relation: string }[];
}

export default function Tickets() {
  const { meta, can } = useSession();
  const [scope, setScope] = useState<Scope>('open');
  const [urgency, setUrgency] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const params = new URLSearchParams();
  if (scope === 'open' || scope === 'warning') params.set('status', 'open');
  if (scope === 'pending') params.set('status', 'pending');
  if (scope === 'done') params.set('status', 'done');
  if (scope === 'warning') params.set('only', 'warning');
  if (urgency) params.set('urgency', urgency);
  if (query) params.set('q', query);
  const [list, reload] = useLoad(() => api<Ticket[]>(`/api/tickets?${params}`), [scope, urgency, query]);

  return (
    <div className="page">
      <PageHead
        title="工单看板"
        sub="超时与即将到期的工单标红；处理时限：特急 30 分钟、紧急 2 小时、一般 24 小时"
        actions={
          <>
            <button className="btn" onClick={reload}>
              <RefreshCw size={15} />
              刷新
            </button>
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} />
              代客建单
            </button>
          </>
        }
      />

      <div className="toolbar">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'open', label: '未完成' },
            { value: 'pending', label: '待派单' },
            { value: 'warning', label: '超时预警' },
            { value: 'done', label: '已完成' },
            { value: 'all', label: '全部' },
          ]}
        />
        <select className="input sm" value={urgency} onChange={(e) => setUrgency(e.target.value)}>
          <option value="">全部紧急度</option>
          {Object.entries(meta.urgency).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <Search size={15} />
          <input placeholder="工单号 / 标题 / 居民 / 手机号" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>

      <div className="card">
        {!list ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty>没有符合条件的工单</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>工单</th>
                <th>紧急度</th>
                <th>房屋 / 居民</th>
                <th>状态</th>
                <th>师傅</th>
                <th>建单</th>
                <th>时限</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id} className={`clickable${t.overdue ? ' row-over' : ''}`} onClick={() => setOpenId(t.id)}>
                  <td>
                    <div className="cell-title">
                      <SourceIcon s={t.source} />
                      <strong>{t.title}</strong>
                    </div>
                    <span className="sub mono">
                      {t.no} · {t.category}
                    </span>
                  </td>
                  <td>
                    <UrgencyBadge u={t.urgency} />
                  </td>
                  <td>
                    <div>{t.house}</div>
                    <span className="sub">{t.resident || '—'}</span>
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[t.status]} dot>
                      {meta.ticket_status[t.status]}
                    </Badge>
                  </td>
                  <td>{t.worker || <span className="muted">未派</span>}</td>
                  <td className="nowrap">{fmtTime(t.created_at)}</td>
                  <td className="nowrap">
                    {['done', 'closed'].includes(t.status) ? (
                      <span className="muted">{fmtTime(t.finished_at)}</span>
                    ) : (
                      <span className={`due ${t.overdue ? 'over' : t.due_soon ? 'soon' : ''}`}>
                        {dueText(t.due_at)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Presence>
        {openId && (
          <TicketDrawer
            id={openId}
            editable={can('supervisor', 'manager')}
            onClose={() => setOpenId(null)}
            onChanged={reload}
          />
        )}
      </Presence>
      <Presence>
        {creating && (
          <NewTicket
            onClose={() => setCreating(false)}
            onCreated={(t) => {
              setCreating(false);
              reload();
              setOpenId(t.id);
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function TicketDrawer({
  id,
  editable,
  onClose,
  onChanged,
}: {
  id: number;
  editable: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { meta } = useSession();
  const toast = useToast();
  const [t, setT] = useState<Ticket>();
  const [assigning, setAssigning] = useState(false);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    api<Ticket>(`/api/tickets/${id}`).then(setT);
  }, [id]);

  const update = (next: Ticket) => {
    setT(next);
    onChanged();
  };
  const move = async (status: string) => {
    try {
      update(await api<Ticket>(`/api/tickets/${id}/status`, { method: 'POST', json: { status } }));
      toast(`已改为「${meta.ticket_status[status]}」`);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <Modal
      title={
        t ? (
          <span className="drawer-title">
            <SourceIcon s={t.source} />
            {t.title}
          </span>
        ) : (
          '工单'
        )
      }
      onClose={onClose}
      width={640}
    >
      {!t ? (
        <Loading />
      ) : (
        <div className="ticket-detail">
          <div className="kv">
            <div>
              <span>工单号</span>
              <b className="mono">{t.no}</b>
            </div>
            <div>
              <span>紧急度</span>
              <UrgencyBadge u={t.urgency} />
            </div>
            <div>
              <span>状态</span>
              <Badge tone={STATUS_TONE[t.status]} dot>
                {meta.ticket_status[t.status]}
              </Badge>
            </div>
            <div>
              <span>分类</span>
              <b>{t.category}</b>
            </div>
            <div>
              <span>房屋</span>
              <b>{t.house}</b>
            </div>
            <div>
              <span>居民</span>
              <b>
                {t.resident || '—'} {t.resident_phone && <small className="muted">{t.resident_phone}</small>}
              </b>
            </div>
            <div>
              <span>师傅</span>
              <b>{t.worker || '未派单'}</b>
            </div>
            <div>
              <span>时限</span>
              {['done', 'closed'].includes(t.status) ? (
                <b>{fmtTime(t.finished_at)} 结束</b>
              ) : (
                <b className={`due ${t.overdue ? 'over' : t.due_soon ? 'soon' : ''}`}>{dueText(t.due_at)}</b>
              )}
            </div>
          </div>
          {t.description && <p className="desc">{t.description}</p>}
          {t.rating && (
            <p className="desc">
              居民评价：{'★'.repeat(t.rating)}
              {'☆'.repeat(5 - t.rating)} {t.comment}
            </p>
          )}

          {editable && !['done', 'closed'].includes(t.status) && (
            <div className="action-row">
              <button className="btn primary" onClick={() => setAssigning(true)}>
                {t.worker ? '改派' : '派单'}
              </button>
              {meta.ticket_transitions[t.status]
                .filter((s) => s !== 'closed')
                .map((s) => (
                  <button key={s} className="btn" onClick={() => move(s)}>
                    标为{meta.ticket_status[s]}
                  </button>
                ))}
              <span className="grow" />
              <button className="btn ghost-danger" onClick={() => setClosing(true)}>
                关闭工单
              </button>
            </div>
          )}

          <h4 className="sec-title">处理记录</h4>
          <ol className="timeline">
            {t.events!.map((e, i) => (
              <li key={i}>
                <span className="tl-time">{fmtTime(e.at)}</span>
                <div>
                  <b>{e.action}</b> <span className="muted">· {e.actor}</span>
                  {e.note && <p>{e.note}</p>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      <Presence>
        {assigning && t && (
          <AssignDialog
            ticket={t}
            onClose={() => setAssigning(false)}
            onDone={(n) => {
              setAssigning(false);
              update(n);
              toast(`已派给 ${n.worker}`);
            }}
          />
        )}
      </Presence>
      <Presence>
        {closing && t && (
          <CloseDialog
            ticket={t}
            onClose={() => setClosing(false)}
            onDone={(n) => {
              setClosing(false);
              update(n);
              toast('工单已关闭');
            }}
          />
        )}
      </Presence>
    </Modal>
  );
}

function AssignDialog({
  ticket,
  onClose,
  onDone,
}: {
  ticket: Ticket;
  onClose: () => void;
  onDone: (t: Ticket) => void;
}) {
  const toast = useToast();
  const [data] = useLoad(() =>
    api<{ skill: string; recommended: Worker[]; others: Worker[] }>(`/api/tickets/${ticket.id}/candidates`),
  );
  const [pick, setPick] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const submit = async () => {
    try {
      onDone(
        await api<Ticket>(`/api/tickets/${ticket.id}/assign`, { method: 'POST', json: { worker_id: pick, note } }),
      );
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const row = (w: Worker, rec: boolean) => (
    <label key={w.id} className={`pick${pick === w.id ? ' on' : ''}${w.id === ticket.worker_id ? ' current' : ''}`}>
      <input
        type="radio"
        name="worker"
        checked={pick === w.id}
        onChange={() => setPick(w.id)}
        disabled={w.id === ticket.worker_id}
      />
      <div className="pick-main">
        <strong>
          {w.name}
          {w.id === ticket.worker_id && <small> · 当前</small>}
        </strong>
        <span>
          {w.skills.join(' · ')} · {w.area}
        </span>
      </div>
      {rec ? (
        <Badge tone="green">手上 {w.open_tickets} 单</Badge>
      ) : (
        <Badge>{w.on_duty ? '技能不符或今日休' : '停用'}</Badge>
      )}
    </label>
  );
  return (
    <Modal
      title={ticket.worker ? '改派师傅' : '派单'}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!pick} onClick={submit}>
            确定
          </button>
        </>
      }
    >
      {!data ? (
        <Loading />
      ) : (
        <>
          <p className="muted small">需要技能「{data.skill}」，今日在岗，按手上未完成工单从少到多排序</p>
          <div className="picks">{data.recommended.map((w) => row(w, true))}</div>
          {data.recommended.length === 0 && <Empty>今天没有匹配技能的在岗师傅</Empty>}
          {data.others.length > 0 && (
            <details className="more">
              <summary>其他师傅（{data.others.length}）</summary>
              <div className="picks">{data.others.map((w) => row(w, false))}</div>
            </details>
          )}
          <Field label="备注（选填）">
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="如：原师傅请假"
            />
          </Field>
        </>
      )}
    </Modal>
  );
}

function CloseDialog({
  ticket,
  onClose,
  onDone,
}: {
  ticket: Ticket;
  onClose: () => void;
  onDone: (t: Ticket) => void;
}) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const submit = async () => {
    try {
      onDone(
        await api<Ticket>(`/api/tickets/${ticket.id}/status`, { method: 'POST', json: { status: 'closed', note } }),
      );
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title="关闭工单"
      onClose={onClose}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn danger" disabled={!note.trim()} onClick={submit}>
            关闭
          </button>
        </>
      }
    >
      <Field label="关闭原因" hint="会记入处理记录，居民端可见">
        <textarea
          className="input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="如：居民自行解决 / 重复报修"
          autoFocus
        />
      </Field>
    </Modal>
  );
}

function NewTicket({ onClose, onCreated }: { onClose: () => void; onCreated: (t: Ticket) => void }) {
  const { meta } = useSession();
  const toast = useToast();
  const [houses] = useLoad(() => api<HouseOption[]>('/api/houses/options'));
  const [f, setF] = useState({
    house_id: 0,
    resident_id: 0,
    category: meta.categories[0],
    urgency: 'normal',
    title: '',
    description: '',
  });
  const house = houses?.find((h) => h.id === f.house_id);
  const submit = async () => {
    try {
      onCreated(
        await api<Ticket>('/api/tickets', { method: 'POST', json: { ...f, resident_id: f.resident_id || null } }),
      );
      toast('已建单');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title="代客建单"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!f.house_id || f.title.trim().length < 2} onClick={submit}>
            建单
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="房屋">
          <select
            className="input"
            value={f.house_id}
            onChange={(e) => setF({ ...f, house_id: +e.target.value, resident_id: 0 })}
          >
            <option value={0}>选择房屋</option>
            {houses?.map((h) => (
              <option key={h.id} value={h.id}>
                {h.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="报修人">
          <select
            className="input"
            value={f.resident_id}
            onChange={(e) => setF({ ...f, resident_id: +e.target.value })}
            disabled={!house}
          >
            <option value={0}>不指定</option>
            {house?.residents.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}（{r.relation}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="分类">
          <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {meta.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field
          label="紧急度"
          hint={`处理时限 ${meta.urgency_limit_minutes[f.urgency] >= 60 ? `${meta.urgency_limit_minutes[f.urgency] / 60} 小时` : `${meta.urgency_limit_minutes[f.urgency]} 分钟`}`}
        >
          <Segmented
            value={f.urgency}
            onChange={(v) => setF({ ...f, urgency: v })}
            options={Object.entries(meta.urgency).map(([value, label]) => ({ value, label }))}
          />
        </Field>
        <Field label="标题" wide>
          <input
            className="input"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            placeholder="一句话说明问题，如：厨房水槽下面漏水"
          />
        </Field>
        <Field label="描述" wide>
          <textarea
            className="input"
            rows={3}
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
