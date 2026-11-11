import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Sheet, useAction, useLoad, useToast } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, type StatusMap, Tag, Timeline, type Tone } from '../kit';
import { type Ev, FormButton, left, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

interface CareOptions {
  channels: Record<string, string>;
  types: Record<string, string>;
  targets: Record<string, string>;
  simulated: string[];
  status: Record<string, string>;
  priority: Record<string, string>;
  limit: Record<string, [number, number]>;
  urgent_words: string[];
  merge_hours: number;
  urge_to_high: number;
  visit_limit_h: number;
  visit_max_tries: number;
  satisfied_min: number;
  reopen_escalate: number;
  close_kinds: Record<string, string>;
  feedback_tags: Record<string, string>;
  liability: Record<string, string>;
  complaint_status: Record<string, string>;
  feedback_status: Record<string, string>;
  communities: { id: number; name: string }[];
  agents: { id: number; name: string }[];
}

interface Row {
  id: number;
  no: string;
  channel: string;
  type: string;
  priority: string;
  community: string;
  community_id: number;
  resident: string;
  phone: string;
  content: string;
  order_id: number | null;
  order_no: string | null;
  provider: string | null;
  agent: string | null;
  status: string;
  target: string | null;
  complaint_id: number | null;
  complaint_status: string | null;
  feedback_id: number | null;
  feedback_status: string | null;
  ext_no: string;
  result: string;
  handler: string;
  escalated: boolean;
  escalate_reason: string;
  urges: number;
  reopens: number;
  visit_tries: number;
  score: number | null;
  close_kind: string | null;
  gov_reply: string;
  created_at: string;
  respond_due: string;
  responded_at: string | null;
  due_at: string;
  done_at: string | null;
  visit_due: string | null;
  closed_at: string | null;
  respond_late: boolean;
  overdue: boolean;
  visit_late: boolean;
}

interface Detail extends Row {
  events: Ev[];
  complaints: {
    id: number;
    status: string;
    liability: string | null;
    compensation: number;
    judge_note: string;
    content: string;
    created_at: string;
  }[];
  feedback: { id: number; status: string; tag: string; assignee: string | null; solution: string } | null;
  order: {
    id: number;
    no: string;
    service: string;
    amount: number;
    status: string;
    provider: string | null;
    rating: number | null;
    closed_at: string | null;
  } | null;
  history: { id: number; no: string; type: string; status: string; created_at: string }[];
  /** 转设备运维时指明了设备：运维监控里的那条告警 */
  alarm: { id: number; no: string; status: string; sn: string } | null;
}

interface Stats {
  total: number;
  respond_rate: number | null;
  ontime_rate: number | null;
  first_time_rate: number | null;
  satisfaction: number | null;
  scored: number;
  avg_hours: number | null;
}

interface OrderPick {
  id: number;
  no: string;
  resident: string;
  service: string;
  provider: string;
  status: string;
  created_at: string;
}

const TONES: Record<string, Tone> = { new: 'solid', doing: 'warn', visit: 'soft', closed: 'ok' };
const PRIORITY_TONE: Record<string, Tone> = { urgent: 'danger', high: 'warn', normal: 'dim' };
const late = (r: Row) => r.respond_late || r.overdue || r.visit_late;
/** 分派后要去哪个页面看处理方那边 */
const TARGET_PATH = (r: { target: string | null; complaint_id: number | null; feedback_id: number | null }) =>
  r.target === 'provider' && r.complaint_id
    ? `/service/complaints?id=${r.complaint_id}`
    : r.target === 'ai' && r.feedback_id
      ? `/feedback/list?id=${r.feedback_id}`
      : '';

/** 处理方那边走到哪了（服务商投诉 / AI 反馈是真状态，设备 / 物业是模拟单号） */
function childText(r: Row, o: CareOptions): string {
  if (r.target === 'provider' && r.complaint_status)
    return `${r.provider ?? ''} · ${o.complaint_status[r.complaint_status]}`;
  if (r.target === 'ai' && r.feedback_status) return `反馈 · ${o.feedback_status[r.feedback_status]}`;
  if (r.ext_no) return `单号 ${r.ext_no}`;
  if (r.target === 'self') return r.handler;
  return '';
}

/** 时限列：没联系居民的先看首次联系；在办的看处理时限；待回访看回访时限 */
function Due({ r, o }: { r: Row; o: CareOptions }) {
  if (r.status === 'closed') return <span className="sub">{o.close_kinds[r.close_kind ?? ''] ?? '—'}</span>;
  const pick =
    !r.responded_at && r.status === 'new'
      ? { label: '联系', at: r.respond_due }
      : r.status === 'visit'
        ? { label: '回访', at: r.visit_due }
        : { label: r.responded_at ? '处理' : '联系', at: r.responded_at ? r.due_at : r.respond_due };
  const l = left(pick.at);
  if (!l) return <span className="muted">—</span>;
  return (
    <span className={l.over ? 'danger-text' : 'sub'}>
      {pick.label} {l.text}
    </span>
  );
}

/** 客服投诉：各渠道的投诉统一登记，分派到服务商、AI、设备运维、物业或客服自己处理，处理结果同步回来，回访满意才办结。 */
export default function Complaints() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<CareOptions>('/api/care/options'));
  const list = useLoad(() => api<{ rows: Row[]; stats: Stats }>('/api/care/tickets'));
  const { me } = useSession();
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const { rows, stats } = list.data;
  const S = statusMap(o.status, TONES);
  const going = rows.filter((r) => r.status !== 'closed');
  const lim = o.limit;
  return (
    <>
      <ListPage
        live
        title="客服投诉"
        sub="电话、App、小程序、12345 转办、网格员的投诉在这里登记，差评、服务单超时转的投诉系统自动补登；分派给负责的一方处理，结果同步回来后客服回访，满意才办结"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 登记投诉
            </button>
          )
        }
        stages={stagesOf(o.status, Object.keys(o.status))}
        stageOf={(r) => r.status}
        flowTitle="受理流程"
        stats={[
          {
            label: '在办',
            value: going.length,
            unit: '件',
            foot: `超时 ${going.filter(late).length} 件 · 已升级 ${going.filter((r) => r.escalated).length} 件`,
          },
          {
            label: '首次联系及时率',
            value: pct(stats.respond_rate),
            foot: `按时处理率 ${pct(stats.ontime_rate)}（近 30 天 ${stats.total} 件）`,
          },
          {
            label: '一次解决率',
            value: pct(stats.first_time_rate),
            foot: stats.avg_hours != null ? `登记到处理完平均 ${stats.avg_hours} 小时` : '回访满意、没退回重办的',
          },
          {
            label: '回访满意度',
            value: stats.satisfaction ?? '—',
            unit: '/ 5',
            foot: `已回访打分 ${stats.scored} 件`,
          },
        ]}
        before={
          <Card title="受理规则" hint="原型里时限按真实时间算，打开页面时补跑">
            <div className="grid g4">
              {[
                [
                  '统一登记',
                  `同一居民同一件事 ${o.merge_hours} 小时内再来电，并到原工单算催办；催到第 ${o.urge_to_high} 次升为高优先级`,
                ],
                [
                  '优先级与时限',
                  `首次联系 / 处理完成：紧急 ${lim.urgent[0] * 60} 分钟 / ${lim.urgent[1]} 小时，高 ${lim.high[0]} / ${lim.high[1]} 小时，普通 ${lim.normal[0]} / ${lim.normal[1]} 小时；超时自动升级给主管`,
                ],
                [
                  '分派',
                  '服务商、AI 两条是真流程，那边处理完自动进待回访；设备运维、物业在别的系统，原型里模拟回单；隐私安全只能客服处理并报主管',
                ],
                [
                  '回访办结',
                  `处理完 ${o.visit_limit_h} 小时内回访；${o.satisfied_min} 星及以上办结，不满意退回原处理方重办，第 ${o.reopen_escalate} 次升级；${o.visit_max_tries} 次没接通按未接通办结；升级的由主管办结，12345 的要回复办理情况`,
                ],
              ].map(([t, d]) => (
                <div key={t}>
                  <div className="cell-title">{t}</div>
                  <div className="sub small" style={{ marginTop: 4 }}>
                    {d}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'late', label: '超时', filter: late },
          { value: 'esc', label: '已升级', filter: (r) => r.escalated && r.status !== 'closed' },
          ...Object.entries(o.targets).map(([k, v]) => ({
            value: k,
            label: v,
            filter: (r: Row) => r.target === k,
          })),
        ]}
        search={(r) => `${r.no} ${r.content} ${r.resident} ${r.phone} ${r.community} ${r.order_no ?? ''}`}
        searchHint="搜单号、内容、居民、电话"
        rows={rows}
        onRow={(r) => setSp({ id: String(r.id) }, { replace: true })}
        columns={[
          {
            title: '投诉内容',
            render: (r) => (
              <>
                <span className="cell-title">{r.content}</span>
                <span className="cell-sub">
                  <span className="mono">{r.no}</span> · {r.community} {r.resident} · {o.channels[r.channel]}
                  {r.urges > 0 && ` · 催办 ${r.urges} 次`}
                </span>
              </>
            ),
          },
          {
            title: '类型',
            render: (r) => (
              <span className="row" style={{ gap: 4 }}>
                <Tag tone={r.type === '隐私安全' ? 'danger' : 'soft'}>{r.type}</Tag>
                {r.priority !== 'normal' && <Tag tone={PRIORITY_TONE[r.priority]}>{o.priority[r.priority]}</Tag>}
              </span>
            ),
            nowrap: true,
          },
          {
            title: '分派到',
            render: (r) =>
              r.target ? (
                <>
                  <span className="sub">{o.targets[r.target]}</span>
                  <span className="cell-sub">{childText(r, o)}</span>
                </>
              ) : (
                <span className="muted">—</span>
              ),
            nowrap: true,
          },
          { title: '时限', render: (r) => <Due r={r} o={o} />, nowrap: true },
          {
            title: '状态',
            render: (r) => (
              <span className="row" style={{ gap: 4 }}>
                <Status map={S} value={r.status} />
                {r.escalated && r.status !== 'closed' && <Tag tone="danger">已升级</Tag>}
              </span>
            ),
            nowrap: true,
          },
        ]}
      />
      {open && <TicketSheet id={open} o={o} S={S} onClose={() => setSp({}, { replace: true })} changed={list.reload} />}
      {creating && (
        <Register
          o={o}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            list.reload();
            setSp({ id: String(id) }, { replace: true });
          }}
        />
      )}
    </>
  );
}

function TicketSheet({
  id,
  o,
  S,
  onClose,
  changed,
}: {
  id: number;
  o: CareOptions;
  S: StatusMap;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/care/tickets/${id}`), [id]);
  const toast = useToast();
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [routing, setRouting] = useState(false);
  const [visiting, setVisiting] = useState(false);
  const x = d.data;
  const path = (a: string) => `/api/care/tickets/${id}/${a}`;
  const can = me.can_write;
  const gov = x?.channel === 'gov';
  const fmt = (iso: string | null) => (iso ? dt(iso) : '—');
  const dueText = (due: string | null, doneAt: string | null) => {
    if (!due) return '—';
    if (doneAt) return `${dt(doneAt)}${doneAt > due ? '（超时）' : '（按时）'}`;
    const l = left(due);
    return <span className={l?.over ? 'danger-text' : ''}>{`${dt(due)} 前 · ${l?.text}`}</span>;
  };
  const to = x ? TARGET_PATH(x) : '';
  return (
    <Sheet
      title={x ? x.no : '工单'}
      width={660}
      onClose={onClose}
      extra={
        x && (
          <span className="row" style={{ gap: 6 }}>
            {x.priority !== 'normal' && <Tag tone={PRIORITY_TONE[x.priority]}>{o.priority[x.priority]}</Tag>}
            <Status map={S} value={x.status} />
          </span>
        )
      }
      footer={(close) =>
        x && (
          <>
            {to && (
              <button className="btn" onClick={() => navigate(to)}>
                去{o.targets[x.target ?? '']}
              </button>
            )}
            {x.order && (
              <button className="btn" onClick={() => navigate(`/service/dispatch?id=${x.order?.id}`)}>
                看服务单
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.status !== 'closed' && (
              <FormButton
                label="居民撤诉"
                title="居民撤诉"
                hint="已转服务商的投诉照常判责（平台要管服务质量），只是不再回访。"
                fields={[
                  { key: 'note', label: '居民为什么撤诉', type: 'textarea' },
                  ...(gov ? [{ key: 'gov', label: '回复 12345 的办理情况', type: 'textarea' as const }] : []),
                ]}
                onOk={(v) => act(path('withdraw'), { note: v.note, gov_reply: v.gov ?? '' }, '已按撤诉办结')}
              />
            )}
            {can && !x.responded_at && x.status !== 'closed' && (
              <ReasonButton
                label="联系居民"
                title="首次联系居民"
                text="核实情况、安抚居民、说明会怎么处理。首次联系有时限，超时会升级给主管。"
                need="联系情况"
                primary={x.status !== 'new'}
                onOk={(r) => act(path('contact'), { note: r }, '已记录联系情况')}
              />
            )}
            {can && x.status === 'new' && (
              <button className="btn primary" onClick={() => setRouting(true)}>
                分派
              </button>
            )}
            {can && x.status === 'doing' && x.target === 'self' && (
              <FormButton
                label="处理完成"
                title="客服处理完成"
                primary
                fields={[{ key: 'note', label: '处理结果（回访时要讲给居民听）', type: 'textarea' }]}
                onOk={(v) => act(path('finish'), { note: v.note }, '已处理，等回访')}
              />
            )}
            {can && x.status === 'doing' && o.simulated.includes(x.target ?? '') && !x.alarm && (
              <FormButton
                label={`模拟：${o.targets[x.target ?? '']}回单`}
                title={`${o.targets[x.target ?? '']}回单（模拟）`}
                primary
                hint="这一步本来是对方系统回传，原型里手工模拟。"
                fields={[{ key: 'note', label: '对方的处理结果', type: 'textarea' }]}
                onOk={(v) => act(path('reply'), { note: v.note }, '已回单，等回访')}
              />
            )}
            {can && x.status === 'visit' && (
              <button className="btn primary" onClick={() => setVisiting(true)}>
                回访
              </button>
            )}
          </>
        )
      }
    >
      {!x ? (
        <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stagesOf(o.status, Object.keys(o.status))} current={x.status} />
            {x.escalated && x.status !== 'closed' && (
              <div className="notice-bar danger mt">
                已升级给主管：{x.escalate_reason}。要主管（管理员）来办结
                {me.role !== 'admin' && '，你可以继续跟进、回访'}。
              </div>
            )}
            {x.status === 'doing' && (x.target === 'provider' || x.target === 'ai') && (
              <div className="notice-bar mt">
                在{o.targets[x.target]}处理（{childText(x, o)}），那边处理完会自动转到待回访。
              </div>
            )}
            {x.status === 'doing' && x.alarm && (
              <div className="notice-bar mt">
                在运维监控处理（告警 {x.alarm.no} · 设备 {x.alarm.sn}），设备恢复后会自动转到待回访。
              </div>
            )}
          </Section>
          <Section title="投诉信息">
            <div className="notice-bar">{x.content}</div>
            <div className="mt">
              <KV
                items={{
                  居民: `${x.resident} · ${x.community}`,
                  联系电话: x.phone || '居民端账号（系统自动转的）',
                  来源: o.channels[x.channel],
                  类型: x.type,
                  优先级: `${o.priority[x.priority]}（联系 ${o.limit[x.priority][0] < 1 ? `${o.limit[x.priority][0] * 60} 分钟` : `${o.limit[x.priority][0]} 小时`} / 处理 ${o.limit[x.priority][1]} 小时）`,
                  受理: x.handler,
                  关联服务单: x.order ? (
                    <span>
                      <span className="mono">{x.order.no}</span> · {x.order.service} · {x.order.provider}
                    </span>
                  ) : (
                    '—'
                  ),
                  涉及智能体: x.agent ?? '—',
                  催办: x.urges ? `${x.urges} 次` : '—',
                  退回重办: x.reopens ? `${x.reopens} 次` : '—',
                }}
              />
            </div>
          </Section>
          <Section title="时限">
            <KV
              items={{
                登记: fmt(x.created_at),
                首次联系: dueText(x.respond_due, x.responded_at),
                处理完成: x.status === 'closed' && !x.done_at ? '—' : dueText(x.due_at, x.done_at),
                回访: x.visit_due ? dueText(x.visit_due, x.closed_at) : '—',
              }}
            />
          </Section>
          {x.target && (
            <Section title={`处理方：${o.targets[x.target]}`}>
              {x.target === 'provider' &&
                x.complaints.map((c) => (
                  <div key={c.id} className="notice-bar" style={{ marginBottom: 8 }}>
                    投诉 #{c.id} · {o.complaint_status[c.status]}
                    {c.liability && ` · ${o.liability[c.liability]}`}
                    {c.compensation > 0 && ` · 赔付 ¥${c.compensation}`}
                    {c.judge_note && `：${c.judge_note}`}
                  </div>
                ))}
              {x.target === 'ai' && x.feedback && (
                <KV
                  items={{
                    'AI 反馈': `#${x.feedback.id} · ${o.feedback_status[x.feedback.status]}`,
                    问题类型: o.feedback_tags[x.feedback.tag],
                    处理人: x.feedback.assignee ?? '待分配',
                  }}
                />
              )}
              {x.alarm ? (
                <KV
                  items={{
                    运维监控告警: (
                      <button className="link" onClick={() => navigate(`/device/monitor?id=${x.alarm?.id}`)}>
                        {x.alarm.no} · {x.alarm.sn}
                      </button>
                    ),
                  }}
                />
              ) : (
                x.ext_no && <KV items={{ 对方单号: `${x.ext_no}（模拟）` }} />
              )}
              {x.result && <div className="notice-bar mt">处理结果：{x.result}</div>}
            </Section>
          )}
          {x.status === 'closed' && (
            <Section title="办结">
              <KV
                items={{
                  办结方式: o.close_kinds[x.close_kind ?? ''],
                  回访满意度: x.score ? `${x.score} 星` : '—',
                  办结时间: fmt(x.closed_at),
                  ...(gov ? { '回复 12345': x.gov_reply || '—' } : {}),
                }}
              />
            </Section>
          )}
          {x.history.length > 0 && (
            <Section title="这位居民的其他投诉">
              {x.history.map((h) => (
                <div key={h.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                  <span>
                    <span className="mono">{h.no}</span> · {h.type}
                  </span>
                  <span className="sub">
                    {dt(h.created_at)} · {o.status[h.status]}
                  </span>
                </div>
              ))}
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {x && routing && (
        <RouteModal
          t={x}
          o={o}
          onClose={() => setRouting(false)}
          onOk={(body) => act(path('route'), body, `已分派到${o.targets[body.target]}`)}
        />
      )}
      {x && visiting && (
        <VisitModal
          t={x}
          o={o}
          onClose={() => setVisiting(false)}
          onOk={(body) =>
            act<{ result: string }>(path('visit'), body, '').then((r) => {
              if (r)
                toast(
                  { closed: '已办结', reopened: '已退回原处理方重办', tried: '已记一次没接通' }[r.result] ?? '已回访',
                );
              return r;
            })
          }
        />
      )}
    </Sheet>
  );
}

/** 关联服务单：这个小区近 30 天派给服务商的单，默认按居民称呼搜 */
function OrderSelect({
  communityId,
  value,
  onChange,
  initial,
}: {
  communityId: number;
  value: number | null;
  onChange: (id: number | null) => void;
  initial: string;
}) {
  const [q, setQ] = useState(initial);
  const list = useLoad(
    () => api<OrderPick[]>(`/api/care/orders?community_id=${communityId}&q=${encodeURIComponent(q)}`),
    [communityId, q],
  );
  return (
    <div>
      <input
        className="input"
        placeholder="按居民称呼或单号搜"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="搜服务单"
      />
      <select
        className="select mt"
        value={value ?? ''}
        onChange={(e) => onChange(Number(e.target.value) || null)}
        aria-label="选服务单"
      >
        <option value="">{list.data?.length ? '选一张服务单' : '没找到近 30 天的服务单'}</option>
        {list.data?.map((r) => (
          <option key={r.id} value={r.id}>
            {r.no} · {r.resident} · {r.service} · {r.provider}
          </option>
        ))}
      </select>
    </div>
  );
}

interface DevicePick {
  id: number;
  sn: string;
  type_name: string;
  place: string;
  status: string;
}

function DeviceSelect({
  communityId,
  value,
  onChange,
}: {
  communityId: number;
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const [q, setQ] = useState('');
  const list = useLoad(
    () => api<DevicePick[]>(`/api/devices/lookup?community_id=${communityId}&q=${encodeURIComponent(q)}`),
    [communityId, q],
  );
  return (
    <div>
      <input
        className="input"
        placeholder="按 SN 或位置（如 3 栋 2 单元 501）搜"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="搜设备"
      />
      <select
        className="select mt"
        value={value ?? ''}
        onChange={(e) => onChange(Number(e.target.value) || null)}
        aria-label="选设备"
      >
        <option value="">{list.data?.length ? '不指定设备' : '这个小区没找到在网设备'}</option>
        {list.data?.map((d) => (
          <option key={d.id} value={d.id}>
            {d.type_name} {d.sn} · {d.place}
            {d.status === 'fault' ? '（故障中）' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

function RouteModal({
  t,
  o,
  onClose,
  onOk,
}: {
  t: Detail;
  o: CareOptions;
  onClose: () => void;
  onOk: (body: {
    target: string;
    order_id: number | null;
    tag: string;
    note: string;
    device_id: number | null;
  }) => Promise<unknown>;
}) {
  const privacy = t.type === '隐私安全';
  const [target, setTarget] = useState(o.types[t.type]);
  const [orderId, setOrderId] = useState<number | null>(t.order_id);
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [tag, setTag] = useState('off_topic');
  const [note, setNote] = useState('');
  return (
    <Modal
      title="分派"
      width={560}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={target === 'provider' && !orderId}
            onClick={async () => {
              const body = { target, order_id: orderId, tag, note, device_id: target === 'device' ? deviceId : null };
              if ((await onOk(body)) !== undefined) close();
            }}
          >
            分派
          </button>
        </>
      )}
    >
      <Field label="分派到" help={`按类型建议：${o.targets[o.types[t.type]]}`}>
        <div className="seg">
          {Object.entries(o.targets).map(([k, v]) => (
            <button
              key={k}
              type="button"
              className={target === k ? 'on' : ''}
              disabled={privacy && k !== 'self'}
              onClick={() => setTarget(k)}
            >
              {v}
            </button>
          ))}
        </div>
      </Field>
      <div className="mt">
        {target === 'provider' && (
          <Field label="关联服务单" required help="生成一条服务商投诉，判责、整改在「服务接入 · 投诉处理」">
            <OrderSelect
              communityId={t.community_id}
              value={orderId}
              onChange={setOrderId}
              initial={t.order_id ? '' : t.resident}
            />
          </Field>
        )}
        {target === 'ai' && (
          <Field label="AI 的问题" help="生成一条 AI 反馈工单，修好后自动转回访">
            <select className="select" value={tag} onChange={(e) => setTag(e.target.value)}>
              {Object.entries(o.feedback_tags).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}
        {target === 'device' && (
          <Field
            label="哪台设备（可不选）"
            help="选了：在「设备与资产 · 运维监控」开一条故障告警，设备恢复后自动转回访；说不清哪台的不选，转设备运维排查（模拟回单）"
          >
            <DeviceSelect communityId={t.community_id} value={deviceId} onChange={setDeviceId} />
          </Field>
        )}
        {o.simulated.includes(target) && !(target === 'device' && deviceId) && (
          <p className="muted small">{o.targets[target]}在别的系统，原型里转过去后用「模拟回单」代替对方回传。</p>
        )}
        {target === 'self' && (
          <p className="muted small">
            {privacy ? '隐私安全类只能客服处理，已报主管。' : '客服自己处理，处理完写结果再回访。'}
          </p>
        )}
      </div>
      <Field label="分派说明（可不填）" full>
        <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

function VisitModal({
  t,
  o,
  onClose,
  onOk,
}: {
  t: Detail;
  o: CareOptions;
  onClose: () => void;
  onOk: (body: { reached: boolean; score: number | null; note: string; gov_reply: string }) => Promise<unknown>;
}) {
  const { me } = useSession();
  const [reached, setReached] = useState(true);
  const [score, setScore] = useState(5);
  const [note, setNote] = useState('');
  const [gov, setGov] = useState('');
  const bad = reached && score < o.satisfied_min;
  const lastTry = !reached && t.visit_tries + 1 >= o.visit_max_tries;
  const closing = (reached && !bad) || lastTry;
  return (
    <Modal
      title="回访居民"
      width={540}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              const r = await onOk({ reached, score: reached ? score : null, note, gov_reply: gov });
              if (r !== undefined) close();
            }}
          >
            {closing ? '办结' : bad ? '退回重办' : '记一次没接通'}
          </button>
        </>
      )}
    >
      {t.result && <div className="notice-bar">处理结果：{t.result}</div>}
      <div className="form-grid mt">
        <Field label="电话接通了吗" full>
          <div className="seg">
            <button type="button" className={reached ? 'on' : ''} onClick={() => setReached(true)}>
              接通了
            </button>
            <button type="button" className={reached ? '' : 'on'} onClick={() => setReached(false)}>
              没接通（已 {t.visit_tries} 次）
            </button>
          </div>
        </Field>
        {reached && (
          <Field label="居民满意度" full help={`${o.satisfied_min} 星及以上算满意并办结；以下退回原处理方重办`}>
            <div className="seg">
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" className={score === s ? 'on' : ''} onClick={() => setScore(s)}>
                  {s} 星
                </button>
              ))}
            </div>
          </Field>
        )}
        <Field label={bad ? '居民怎么说（必填，会退给处理方）' : '回访记录'} full>
          <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {closing && t.channel === 'gov' && (
          <Field label="回复 12345 的办理情况" required full>
            <textarea className="textarea" rows={2} value={gov} onChange={(e) => setGov(e.target.value)} />
          </Field>
        )}
      </div>
      {lastTry && <p className="muted small mt">这是第 {o.visit_max_tries} 次没接通，会按「回访未接通」办结。</p>}
      {bad && t.reopens + 1 >= o.reopen_escalate && (
        <p className="danger-text small mt">这是第 {t.reopens + 1} 次退回，会升级给主管。</p>
      )}
      {closing && t.escalated && me.role !== 'admin' && (
        <p className="danger-text small mt">这张工单已升级给主管，办结要主管（管理员）来做。</p>
      )}
    </Modal>
  );
}

function Register({ o, onClose, onDone }: { o: CareOptions; onClose: () => void; onDone: (id: number) => void }) {
  const { run, busy } = useAction();
  const toast = useToast();
  const channels = Object.entries(o.channels).filter(([k]) => k !== 'auto');
  const [f, setF] = useState({
    channel: 'phone',
    type: '服务质量',
    community_id: o.communities[0]?.id ?? 0,
    resident: '',
    phone: '',
    content: '',
    agent_id: null as number | null,
    order_id: null as number | null,
  });
  const urgent = f.type === '隐私安全' || o.urgent_words.some((w) => f.content.includes(w));
  const pri = urgent ? 'urgent' : f.channel === 'gov' ? 'high' : 'normal';
  const needOrder = o.types[f.type] === 'provider';
  return (
    <Modal
      title="登记投诉"
      width={600}
      onClose={onClose}
      footer={(close) => (
        <>
          <span className="sub small">
            将按 <b>{o.priority[pri]}</b> 处理：
            {o.limit[pri][0] < 1 ? `${o.limit[pri][0] * 60} 分钟` : `${o.limit[pri][0]} 小时`}
            内联系居民，{o.limit[pri][1]} 小时内处理完
          </span>
          <div className="grow" />
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.resident.trim() || !f.phone.trim() || !f.content.trim()}
            onClick={async () => {
              const r = await run(() =>
                api<{ id: number; no: string; merged: boolean }>('/api/care/tickets', {
                  method: 'POST',
                  json: {
                    ...f,
                    order_id: needOrder ? f.order_id : null,
                    agent_id: f.type === 'AI 回答问题' ? f.agent_id : null,
                  },
                }),
              );
              if (!r) return;
              toast(r.merged ? `同一件事已有工单 ${r.no}，已并进去算一次催办` : `已登记 ${r.no}，请联系居民并分派`);
              close();
              onDone(r.id);
            }}
          >
            登记
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="来源" htmlFor="cp-src">
          <select
            id="cp-src"
            className="select"
            value={f.channel}
            onChange={(e) => setF({ ...f, channel: e.target.value })}
          >
            {channels.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="类型" htmlFor="cp-type" help={`建议分派：${o.targets[o.types[f.type]]}`}>
          <select id="cp-type" className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.keys(o.types).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="小区" htmlFor="cp-comm">
          <select
            id="cp-comm"
            className="select"
            value={f.community_id}
            onChange={(e) => setF({ ...f, community_id: Number(e.target.value), order_id: null })}
          >
            {o.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="居民称呼" required htmlFor="cp-name">
          <input
            id="cp-name"
            className="input"
            placeholder="如：张阿姨"
            value={f.resident}
            onChange={(e) => setF({ ...f, resident: e.target.value })}
          />
        </Field>
        <Field label="联系电话" required htmlFor="cp-phone" help={`${o.merge_hours} 小时内同一电话同一件事会并单`}>
          <input
            id="cp-phone"
            className="input"
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </Field>
        {f.type === 'AI 回答问题' ? (
          <Field label="涉及智能体" htmlFor="cp-agent">
            <select
              id="cp-agent"
              className="select"
              value={f.agent_id ?? ''}
              onChange={(e) => setF({ ...f, agent_id: Number(e.target.value) || null })}
            >
              <option value="">不确定</option>
              {o.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div />
        )}
        {needOrder && (
          <Field label="关联服务单（转服务商时必须有）" full>
            <OrderSelect
              key={f.community_id}
              communityId={f.community_id}
              value={f.order_id}
              onChange={(id) => setF({ ...f, order_id: id })}
              initial={f.resident}
            />
          </Field>
        )}
        <Field
          label="投诉内容"
          required
          full
          htmlFor="cp-content"
          help="提到摔伤、进不去门、漏电、燃气等会自动按紧急处理"
        >
          <textarea
            id="cp-content"
            className="textarea"
            rows={3}
            value={f.content}
            onChange={(e) => setF({ ...f, content: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
