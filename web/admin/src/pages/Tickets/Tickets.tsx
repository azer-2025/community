import {
  Bot,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Clock3,
  Plus,
  RefreshCw,
  Search,
  Siren,
  UserRound,
  UserRoundCog,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { HouseOption } from '../../api/houses';
import type { Ticket, TicketPhoto } from '../../api/tickets';
import type { Worker } from '../../api/workers';
import {
  Badge,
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
import { ago, dueText, fmtTime } from '../../format';
import { useSession } from '../../session';
import './tickets.css';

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

const isFinished = (t: Ticket) => ['done', 'closed'].includes(t.status);

export default function Tickets() {
  const { meta, can } = useSession();
  const toast = useToast();
  const [scope, setScope] = useState<Scope>('open');
  const [urgency, setUrgency] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [batch, setBatch] = useState<'assign' | 'close' | null>(null);
  const editable = can('supervisor', 'manager');

  const params = new URLSearchParams();
  if (scope === 'open' || scope === 'warning') params.set('status', 'open');
  if (scope === 'pending') params.set('status', 'pending');
  if (scope === 'done') params.set('status', 'done');
  if (scope === 'warning') params.set('only', 'warning');
  if (urgency) params.set('urgency', urgency);
  if (query) params.set('q', query);
  const [list, reload] = useLoad(() => api<Ticket[]>(`/api/tickets?${params}`), [scope, urgency, query], true);
  // 批量操作只针对未结束的单；换筛选或刷新后，已不在列表里的勾选自动去掉
  const selectable = useMemo(() => (list ?? []).filter((t) => !isFinished(t)), [list]);
  const selected = selectable.filter((t) => picked.has(t.id));
  const allPicked = selectable.length > 0 && selected.length === selectable.length;
  const counts = useMemo(() => {
    const open = (list ?? []).filter((t) => !isFinished(t));
    return {
      over: open.filter((t) => t.overdue).length,
      soon: open.filter((t) => !t.overdue && t.due_soon).length,
      pending: open.filter((t) => t.status === 'pending').length,
    };
  }, [list]);
  const toggle = (id: number) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const batchDone = (msg: string) => {
    setBatch(null);
    setPicked(new Set());
    reload();
    toast(msg);
  };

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

      <div className={`card tk-card${selected.length > 0 ? ' tk-card-batch' : ''}`}>
        {list && list.length > 0 && (
          <div className="tk-sum">
            <span>
              共 <b>{list.length}</b> 张
            </span>
            {counts.over > 0 && (
              <span className="tk-sum-item over">
                <i />
                超时 <b>{counts.over}</b>
              </span>
            )}
            {counts.soon > 0 && (
              <span className="tk-sum-item soon">
                <i />
                快到期 <b>{counts.soon}</b>
              </span>
            )}
            {counts.pending > 0 && (
              <span className="tk-sum-item pending">
                <i />
                待派单 <b>{counts.pending}</b>
              </span>
            )}
          </div>
        )}
        {!list ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty>没有符合条件的工单</Empty>
        ) : (
          <table className="table tk-table">
            <colgroup>
              {editable && <col className="tk-c-check" />}
              <col />
              <col className="tk-c-house" />
              <col className="tk-c-status" />
              <col className="tk-c-worker" />
              <col className="tk-c-due" />
            </colgroup>
            <thead>
              <tr>
                {editable && (
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="选中全部未结束的工单"
                      ref={(el) => {
                        if (el) el.indeterminate = selected.length > 0 && !allPicked;
                      }}
                      checked={allPicked}
                      disabled={selectable.length === 0}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(selectable.map((t) => t.id)))}
                    />
                  </th>
                )}
                <th>工单</th>
                <th>房屋 / 居民</th>
                <th>状态</th>
                <th>师傅</th>
                <th>时限</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr
                  key={t.id}
                  className={`clickable${picked.has(t.id) ? ' row-picked' : ''}${isFinished(t) ? ' row-ended' : ''}`}
                  onClick={() => setOpenId(t.id)}
                >
                  {editable && (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: 只拦截冒泡，避免点勾选框时打开详情；键盘操作在勾选框本身
                    <td className="check" onClick={(e) => e.stopPropagation()}>
                      {!isFinished(t) && (
                        <label className="tk-hit">
                          <input
                            type="checkbox"
                            aria-label={`选中 ${t.no}`}
                            checked={picked.has(t.id)}
                            onChange={() => toggle(t.id)}
                          />
                        </label>
                      )}
                    </td>
                  )}
                  <td>
                    <div className="tk-title">
                      {t.urgency !== 'normal' && (
                        <span className={`tk-urg tk-urg-${t.urgency}`}>{meta.urgency[t.urgency]}</span>
                      )}
                      <strong>{t.title}</strong>
                    </div>
                    <div className="tk-meta">
                      <SourceIcon s={t.source} />
                      <span className="mono">{t.no}</span>
                      <span className="tk-dot-sep" />
                      <span>{t.category}</span>
                    </div>
                  </td>
                  <td>
                    <div className="tk-house">{t.house}</div>
                    <span className="sub">{t.resident || '—'}</span>
                  </td>
                  <td>
                    <span className={`tk-status s-${STATUS_TONE[t.status]}`}>
                      <i />
                      {meta.ticket_status[t.status]}
                    </span>
                  </td>
                  <td>
                    {t.worker ? (
                      <span className="tk-worker">
                        <span className="tk-ava">{t.worker.slice(0, 1)}</span>
                        {t.worker}
                      </span>
                    ) : (
                      <span className="tk-unassigned">待派</span>
                    )}
                  </td>
                  <td>
                    {isFinished(t) ? (
                      <span className="tk-due done">{fmtTime(t.finished_at)} 完成</span>
                    ) : (
                      <span className={`tk-due${t.overdue ? ' over' : t.due_soon ? ' soon' : ''}`}>
                        {(t.overdue || t.due_soon) && <Clock3 size={13} strokeWidth={2.2} />}
                        {dueText(t.due_at)}
                      </span>
                    )}
                    <span className="sub">{ago(t.created_at)}建单</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selected.length > 0 && (
        <div className="tk-batch" role="toolbar" aria-label="批量操作">
          <span className="tk-batch-n">
            已选 <b>{selected.length}</b> 张
          </span>
          <span className="tk-batch-sep" />
          <button type="button" onClick={() => setBatch('assign')}>
            <UserRoundCog size={15} />
            派单 / 改派
          </button>
          <button type="button" className="danger" onClick={() => setBatch('close')}>
            <CircleX size={15} />
            关闭
          </button>
          <span className="tk-batch-sep" />
          <button type="button" className="icon" aria-label="取消选择" onClick={() => setPicked(new Set())}>
            <X size={16} />
          </button>
        </div>
      )}

      <Presence>
        {openId && <TicketDrawer id={openId} editable={editable} onClose={() => setOpenId(null)} onChanged={reload} />}
      </Presence>
      <Presence>
        {batch === 'assign' && (
          <BatchAssignDialog
            tickets={selected}
            onClose={() => setBatch(null)}
            onDone={(worker) => batchDone(`${selected.length} 张工单已派给 ${worker}`)}
          />
        )}
      </Presence>
      <Presence>
        {batch === 'close' && (
          <BatchCloseDialog
            tickets={selected}
            onClose={() => setBatch(null)}
            onDone={(n) => batchDone(`已关闭 ${n} 张工单`)}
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
  const [current, refresh] = useLoad(() => api<Ticket>(`/api/tickets/${id}`), [id], true);
  const t = current?.id === id ? current : undefined;
  const [assigning, setAssigning] = useState(false);
  const [closing, setClosing] = useState(false);
  const [viewing, setViewing] = useState<{ photos: TicketPhoto[]; index: number } | null>(null);

  const update = (_next: Ticket) => {
    refresh();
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
                  {e.photos.length > 0 && (
                    <div className="tl-photos">
                      {e.photos.map((p, n) => (
                        <button
                          key={p.id}
                          className="tl-photo"
                          onClick={() => setViewing({ photos: e.photos, index: n })}
                        >
                          <img src={p.thumb} alt={`${e.action}照片 ${n + 1}`} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  )}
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
        {viewing && (
          <PhotoViewer
            photos={viewing.photos}
            index={viewing.index}
            onIndex={(index) => setViewing({ ...viewing, index })}
            onClose={() => setViewing(null)}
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
  const reassign = Boolean(ticket.worker);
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
          <button className="btn primary" disabled={!pick || (reassign && !note.trim())} onClick={submit}>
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
          <Field label={reassign ? '改派原因' : '备注（选填）'} hint={reassign ? '必填，会记入处理记录' : undefined}>
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={reassign ? '如：原师傅请假' : '如：先电话联系居民'}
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

function BatchAssignDialog({
  tickets,
  onClose,
  onDone,
}: {
  tickets: Ticket[];
  onClose: () => void;
  onDone: (worker: string) => void;
}) {
  const { meta } = useSession();
  const toast = useToast();
  const [workers] = useLoad(() => api<Worker[]>('/api/workers'));
  const [pick, setPick] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const reassigning = tickets.filter((t) => t.worker);
  const worker = workers?.find((w) => w.id === pick);
  const skills = [...new Set(tickets.map((t) => meta.category_skill[t.category]))];
  const fits = (w: Worker) => skills.filter((s) => w.skills.includes(s)).length;
  // 技能对得上的多的排前面，再按手上未完成单从少到多；停用的放最后
  const sorted = [...(workers ?? [])].sort(
    (a, b) => Number(b.on_duty) - Number(a.on_duty) || fits(b) - fits(a) || a.open_tickets - b.open_tickets,
  );
  const unfit = worker ? tickets.filter((t) => !worker.skills.includes(meta.category_skill[t.category])) : [];
  const same = worker ? tickets.filter((t) => t.worker_id === worker.id) : [];
  const submit = async () => {
    try {
      await api<Ticket[]>('/api/tickets/batch/assign', {
        method: 'POST',
        json: { ids: tickets.map((t) => t.id), worker_id: pick, note },
      });
      onDone(worker?.name ?? '');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`批量派单 / 改派 · ${tickets.length} 张`}
      onClose={onClose}
      width={540}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!pick || same.length > 0 || (reassigning.length > 0 && !note.trim())}
            onClick={submit}
          >
            确定
          </button>
        </>
      }
    >
      {!workers ? (
        <Loading />
      ) : (
        <>
          <p className="muted small">
            需要技能：{skills.join('、')}。
            {reassigning.length > 0 && `其中 ${reassigning.length} 张已派过师傅，本次为改派。`}
          </p>
          <div className="picks">
            {sorted.map((w) => (
              <label key={w.id} className={`pick${pick === w.id ? ' on' : ''}${w.on_duty ? '' : ' current'}`}>
                <input
                  type="radio"
                  name="batch-worker"
                  checked={pick === w.id}
                  onChange={() => setPick(w.id)}
                  disabled={!w.on_duty}
                />
                <div className="pick-main">
                  <strong>{w.name}</strong>
                  <span>
                    {w.skills.join(' · ')} · {w.area}
                  </span>
                </div>
                {w.on_duty ? <Badge tone="green">手上 {w.open_tickets} 单</Badge> : <Badge>停用</Badge>}
              </label>
            ))}
          </div>
          {unfit.length > 0 && (
            <p className="warn-note">
              {worker?.name}没有这些工单需要的技能：{unfit.map((t) => `${t.no}（${t.category}）`).join('、')}
            </p>
          )}
          {same.length > 0 && (
            <p className="warn-note">
              {same.map((t) => t.no).join('、')} 已经是{worker?.name}在处理，请从选择里去掉
            </p>
          )}
          <Field
            label={reassigning.length > 0 ? '改派原因' : '备注（选填）'}
            hint={reassigning.length > 0 ? '必填，每张工单的处理记录里都会记上' : undefined}
          >
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={reassigning.length > 0 ? '如：原师傅请假' : '如：同一处问题，一起处理'}
            />
          </Field>
        </>
      )}
    </Modal>
  );
}

function BatchCloseDialog({
  tickets,
  onClose,
  onDone,
}: {
  tickets: Ticket[];
  onClose: () => void;
  onDone: (closed: number) => void;
}) {
  const { meta } = useSession();
  const toast = useToast();
  const [note, setNote] = useState('');
  // 按 backend/app/rules/tickets.py 的状态流转，能直接关闭的才提交；其余（如待验收）列出来，本次不处理
  const closable = tickets.filter((t) => meta.ticket_transitions[t.status].includes('closed'));
  const skipped = tickets.filter((t) => !closable.includes(t));
  const submit = async () => {
    try {
      await api<Ticket[]>('/api/tickets/batch/close', {
        method: 'POST',
        json: { ids: closable.map((t) => t.id), note },
      });
      onDone(closable.length);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`批量关闭 · ${closable.length} 张`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn danger" disabled={!note.trim() || closable.length === 0} onClick={submit}>
            关闭 {closable.length} 张工单
          </button>
        </>
      }
    >
      {skipped.length > 0 && (
        <p className="warn-note">
          {skipped.map((t) => `${t.no}（${meta.ticket_status[t.status]}）`).join('、')} 不能直接关闭，本次不处理
        </p>
      )}
      <ul className="batch-list">
        {closable.map((t) => (
          <li key={t.id}>
            <span className="mono">{t.no}</span> {t.title}
            <span className="muted"> · {t.house}</span>
          </li>
        ))}
      </ul>
      <Field label="关闭原因" hint="每张工单的处理记录里都会记上，居民端可见">
        <textarea
          className="input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="如：同一处问题重复报修 / 居民自行解决"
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

/** 看大图：左右键、两侧按钮切换同一条处理记录里的照片；大图没加载出来前先显示缩略图 */
function PhotoViewer({
  photos,
  index,
  onIndex,
  onClose,
}: {
  photos: TicketPhoto[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const p = photos[index];
  const many = photos.length > 1;
  const go = (step: number) => onIndex((index + step + photos.length) % photos.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: go 每次渲染都是新的，只按当前张数和位置重新绑
  useEffect(() => {
    if (!many) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, many]);
  return (
    <Modal title={many ? `照片 ${index + 1} / ${photos.length}` : '照片'} onClose={onClose} width={760}>
      <div className="photo-stage" style={{ aspectRatio: `${p.width} / ${p.height}` }}>
        <img className="photo-thumb-bg" src={p.thumb} alt="" aria-hidden />
        <img key={p.id} className="photo-full" src={p.url} alt={`照片 ${index + 1}`} />
        {many && (
          <>
            <button className="photo-nav prev" onClick={() => go(-1)} aria-label="上一张">
              <ChevronLeft size={22} />
            </button>
            <button className="photo-nav next" onClick={() => go(1)} aria-label="下一张">
              <ChevronRight size={22} />
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
