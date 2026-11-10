import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, FormButton, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { MarketOptions } from './Members';

interface Stats {
  signed: number;
  waitlist: number;
  cancelled: number;
  arrived: number;
  absent: number;
  seats_left: number;
  arrive_rate: number | null;
  onsite_regs: number;
  onsite_valid: number;
  onsite_orders: number;
  rated: number;
  score: number | null;
  cost_per_head: number | null;
}
interface EventRow {
  id: number;
  no: string;
  name: string;
  community: string;
  community_id: number;
  place: string;
  start_at: string;
  end_at: string;
  signup_close: string;
  capacity: number;
  budget: number;
  spent: number | null;
  partners: { id: number; name: string }[];
  checklist: Record<string, boolean>;
  status: string;
  channel: string | null;
  note: string;
  opinion: string;
  summary: string;
  cancel_reason: string;
  created_by: string;
  created_at: string;
  stats: Stats;
}
interface Detail extends EventRow {
  signups: {
    id: number;
    resident: string;
    house: string;
    status: string;
    signed_at: string;
    arrived_at: string | null;
  }[];
  events: Ev[];
}

const TONES = {
  plan: 'soft',
  approve: 'warn',
  warm: 'solid',
  signup: 'solid',
  live: 'ok',
  review: 'warn',
  done: 'ok',
  cancelled: 'dim',
  rejected: 'dim',
} as const;
const SIGN_TONES = { signed: 'solid', waitlist: 'warn', cancelled: 'dim', arrived: 'ok', absent: 'danger' } as const;

/** 活动策划：社区线下活动从策划、审批、预热（准备清单）、报名（满员候补）到进行、复盘。审批通过自动生成现场注册渠道码。 */
export default function Campaigns() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<MarketOptions>('/api/market/options'));
  const list = useLoad(() => api<EventRow[]>('/api/market/events'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.event_status, TONES);
  const done = rows.filter((r) => ['review', 'done'].includes(r.status));
  const went = done.reduce((s, r) => s + r.stats.arrived, 0);
  const signed = done.reduce((s, r) => s + r.stats.arrived + r.stats.absent, 0);
  const regs = rows.reduce((s, r) => s + r.stats.onsite_regs, 0);
  const finished = rows.filter((r) => r.status === 'done');
  return (
    <>
      <ListPage
        title="活动策划"
        live
        sub={`开始前至少 ${o.min_lead_days} 天提交审批；准备清单必做项完成才能开放报名，满员进候补、有人取消自动递补，开始前 ${o.signup_close_hours} 小时截止；到场居民活动后推送评价`}
        actions={<NewEvent o={o} done={list.reload} />}
        stages={stagesOf(o.event_status, o.event_stages)}
        stageOf={(r) => r.status}
        flowTitle="活动流程"
        stats={[
          {
            label: '进行中的活动',
            value: rows.filter((r) => ['warm', 'signup', 'live'].includes(r.status)).length,
            unit: '场',
            foot: `待审批 ${rows.filter((r) => r.status === 'approve').length} 场`,
          },
          {
            label: '到场率',
            value: pct(signed ? went / signed : null),
            foot: `已办 ${done.length} 场，到场 ${went} 人`,
          },
          { label: '现场注册', value: regs, unit: '人', foot: '扫活动渠道码注册的新居民' },
          {
            label: '预算执行',
            value: finished.length
              ? pct(
                  finished.reduce((s, r) => s + (r.spent ?? 0), 0) /
                    Math.max(
                      1,
                      finished.reduce((s, r) => s + r.budget, 0),
                    ),
                )
              : '—',
            foot: `已复盘 ${finished.length} 场：实际花费 / 预算`,
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'todo', label: '要处理', filter: (r) => ['plan', 'approve', 'warm', 'review'].includes(r.status) },
          { value: 'up', label: '报名中', filter: (r) => r.status === 'signup' },
          { value: 'done', label: '已复盘', filter: (r) => r.status === 'done' },
        ]}
        search={(r) => `${r.no} ${r.name} ${r.community} ${r.place}`}
        searchHint="搜活动名、小区、地点"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '活动',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.community} · {r.place}
                </span>
              </>
            ),
          },
          { title: '时间', render: (r) => <span className="sub">{dt(r.start_at)}</span>, nowrap: true },
          {
            title: '报名',
            render: (r) => (
              <span className="num">
                {r.stats.signed + r.stats.arrived + r.stats.absent} / {r.capacity}
                {r.stats.waitlist > 0 && <span className="cell-sub">候补 {r.stats.waitlist}</span>}
              </span>
            ),
            align: 'r',
            nowrap: true,
          },
          {
            title: '到场',
            render: (r) => (r.stats.arrive_rate == null ? '—' : `${r.stats.arrived} 人 · ${pct(r.stats.arrive_rate)}`),
            align: 'r',
            nowrap: true,
          },
          {
            title: '预算',
            render: (r) => (
              <>
                {yuan(r.budget)}
                {r.spent != null && <span className="cell-sub">花了 {yuan(r.spent)}</span>}
              </>
            ),
            align: 'r',
          },
          { title: '环节', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && <EventSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
    </>
  );
}

function NewEvent({ o, done }: { o: MarketOptions; done: () => void }) {
  const navigate = useNavigate();
  const { act } = useAct(done);
  const [open, setOpen] = useState(false);
  const init = () => {
    const d = new Date(`${o.today}T00:00:00`);
    const day = new Date(d.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    return {
      name: '',
      community_id: o.communities[0]?.id ?? 0,
      place: '',
      day,
      from: '09:30',
      to: '11:30',
      capacity: '50',
      budget: '1000',
      partners: [] as number[],
      note: '',
    };
  };
  const [v, setV] = useState(init);
  const provs = o.providers.filter((p) => p.communities.includes(v.community_id));
  const iso = (t: string) => new Date(`${v.day}T${t}:00+08:00`).toISOString();
  return (
    <>
      <button
        className="btn primary"
        onClick={() => {
          setV(init());
          setOpen(true);
        }}
      >
        <Plus size={16} /> 新建活动
      </button>
      {open && (
        <Modal
          title="新建活动"
          width={600}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!v.name.trim() || !v.place.trim()}
                onClick={async () => {
                  const r = await act<{ id: number }>(
                    '/api/market/events',
                    {
                      name: v.name,
                      community_id: v.community_id,
                      place: v.place,
                      start_at: iso(v.from),
                      end_at: iso(v.to),
                      capacity: Number(v.capacity),
                      budget: Number(v.budget),
                      partners: v.partners,
                      note: v.note,
                    },
                    '活动已创建，提交审批后开始预热',
                  );
                  if (r) {
                    close();
                    navigate(`/product/campaigns?id=${r.id}`, { replace: true });
                  }
                }}
              >
                保存策划
              </button>
            </>
          )}
        >
          <div className="form-grid">
            <Field label="活动名称" required full>
              <input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
            </Field>
            <Field label="小区" required>
              <select
                className="select"
                value={v.community_id}
                onChange={(e) => setV({ ...v, community_id: Number(e.target.value), partners: [] })}
              >
                {o.communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="地点" required>
              <input className="input" value={v.place} onChange={(e) => setV({ ...v, place: e.target.value })} />
            </Field>
            <Field label="日期" required help={`至少 ${o.min_lead_days} 天前提交审批`}>
              <input
                className="input"
                type="date"
                value={v.day}
                onChange={(e) => setV({ ...v, day: e.target.value })}
              />
            </Field>
            <Field label="时间（北京时间）" required>
              <div className="row">
                <input
                  className="input"
                  type="time"
                  value={v.from}
                  onChange={(e) => setV({ ...v, from: e.target.value })}
                />
                <span className="muted">至</span>
                <input
                  className="input"
                  type="time"
                  value={v.to}
                  onChange={(e) => setV({ ...v, to: e.target.value })}
                />
              </div>
            </Field>
            <Field label="名额" required>
              <input
                className="input"
                type="number"
                value={v.capacity}
                onChange={(e) => setV({ ...v, capacity: e.target.value })}
              />
            </Field>
            <Field label="预算（元）">
              <input
                className="input"
                type="number"
                value={v.budget}
                onChange={(e) => setV({ ...v, budget: e.target.value })}
              />
            </Field>
            <Field label="合作方" full help="只能选在这个小区接单的服务商">
              {provs.length ? (
                <MultiChips
                  options={provs.map((p) => ({ value: p.id, label: `${p.name}（${p.category}）` }))}
                  value={v.partners}
                  onChange={(x) => setV({ ...v, partners: x })}
                />
              ) : (
                <span className="muted small">这个小区还没有入驻的服务商</span>
              )}
            </Field>
            <Field label="活动内容" full>
              <textarea
                className="textarea"
                rows={2}
                value={v.note}
                onChange={(e) => setV({ ...v, note: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

function EventSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: MarketOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/market/events/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/market/events/${id}/${a}`;
  const can = me.can_write;
  const admin = me.role === 'admin';
  const left = x
    ? Object.entries(o.checklist)
        .filter(([k, c]) => c.required && !x.checklist[k])
        .map(([, c]) => c.name)
    : [];
  return (
    <Sheet
      title={x?.name ?? '社区活动'}
      width={680}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.event_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.channel && (
              <button className="btn" onClick={() => navigate('/user/channels')}>
                看现场注册渠道码
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && ['plan', 'approve', 'warm', 'signup'].includes(x.status) && (
              <ReasonButton
                label="取消活动"
                title="取消活动"
                text="已报名的居民会收到短信通知；现场注册码同时停用。"
                need="取消原因"
                danger
                onOk={(r) => act(path('cancel'), { note: r }, '已取消')}
              />
            )}
            {can && x.status === 'plan' && (
              <button className="btn primary" onClick={() => act(path('submit'), {}, '已提交审批')}>
                提交审批
              </button>
            )}
            {can && admin && x.status === 'approve' && (
              <>
                <ReasonButton
                  label="驳回"
                  title="驳回活动"
                  text="写清楚哪里要改。"
                  need="驳回意见"
                  danger
                  onOk={(r) => act(path('decide'), { ok: false, note: r }, '已驳回')}
                />
                <button className="btn primary" onClick={() => act(path('decide'), { ok: true }, '已通过，开始预热')}>
                  审批通过
                </button>
              </>
            )}
            {can && x.status === 'warm' && (
              <button
                className="btn primary"
                disabled={left.length > 0}
                title={left.length ? `还差：${left.join('、')}` : ''}
                onClick={() => act(path('open'), {}, '已开放报名')}
              >
                开放报名
              </button>
            )}
            {can && x.status === 'review' && (
              <FormButton
                label="写复盘"
                title="活动复盘"
                primary
                fields={[
                  { key: 'spent', label: '实际花费（元）', type: 'number', init: String(x.budget) },
                  { key: 'note', label: '复盘总结', type: 'textarea' },
                ]}
                hint="到场、现场注册、评价这些数据系统已经算好了。"
                onOk={(v) => act(path('finish'), { spent: Number(v.spent), note: v.note }, '已复盘')}
              />
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip
              stages={stagesOf(o.event_status, o.event_stages)}
              current={x.status === 'rejected' ? 'approve' : x.status === 'cancelled' ? 'plan' : x.status}
              failed={['rejected', 'cancelled'].includes(x.status)}
            />
            {x.status === 'rejected' && <div className="notice-bar danger mt">已驳回：{x.opinion}</div>}
            {x.status === 'cancelled' && <div className="notice-bar mt">已取消：{x.cancel_reason}</div>}
            {x.status === 'approve' && !admin && <div className="notice-bar mt">等管理员审批</div>}
          </Section>
          <Section title="活动信息">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                地点: `${x.community} · ${x.place}`,
                时间: `${dt(x.start_at)} ~ ${dt(x.end_at).slice(-5)}`,
                报名截止: dt(x.signup_close),
                名额: `${x.capacity} 人`,
                合作方: x.partners.map((p) => p.name).join('、') || '无',
                预算: yuan(x.budget),
                现场注册码: x.channel ? <span className="mono">{x.channel}</span> : '审批通过后生成',
                策划: `${x.created_by} · ${dt(x.created_at)}`,
                内容: x.note || '—',
              }}
            />
          </Section>
          {['warm', 'signup', 'live', 'review', 'done'].includes(x.status) && (
            <Section title="准备清单" extra={<span className="muted small">带 * 的做完才能开放报名</span>}>
              <div className="stack">
                {Object.entries(o.checklist).map(([k, c]) => (
                  <label className="row small" key={k}>
                    <input
                      type="checkbox"
                      checked={!!x.checklist[k]}
                      disabled={!can || !['warm', 'signup'].includes(x.status)}
                      onChange={(e) => act(path('check'), { key: k, done: e.target.checked }, '已更新')}
                    />
                    <span>
                      {c.name}
                      {c.required && <span className="danger-text"> *</span>}
                    </span>
                  </label>
                ))}
              </div>
            </Section>
          )}
          {x.signups.length > 0 && (
            <Section title="报名" extra={<span className="muted small">满员进候补，取消后按报名先后递补</span>}>
              <div className="row small" style={{ marginBottom: 8 }}>
                <span className="sub">名额</span>
                <div className="grow">
                  <Meter
                    value={x.stats.signed + x.stats.arrived + x.stats.absent}
                    max={x.capacity}
                    text={`${x.stats.signed + x.stats.arrived + x.stats.absent} / ${x.capacity}${x.stats.waitlist ? `，候补 ${x.stats.waitlist}` : ''}`}
                  />
                </div>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>居民</th>
                      <th>报名</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.signups.slice(0, 40).map((s) => (
                      <tr key={s.id}>
                        <td>
                          {s.resident}
                          <span className="cell-sub">{s.house}</span>
                        </td>
                        <td className="sub nowrap">{dt(s.signed_at)}</td>
                        <td>
                          <Tag tone={SIGN_TONES[s.status as keyof typeof SIGN_TONES]}>{o.signup_status[s.status]}</Tag>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
          {['live', 'review', 'done'].includes(x.status) && (
            <Section title="复盘数据">
              <KV
                items={{
                  到场: `${x.stats.arrived} 人，没来 ${x.stats.absent} 人（到场率 ${pct(x.stats.arrive_rate)}）`,
                  现场注册: `${x.stats.onsite_regs} 人，有效 ${x.stats.onsite_valid}，已首单 ${x.stats.onsite_orders}`,
                  评价: x.stats.score == null ? '还没人评' : `${x.stats.score} 星（${x.stats.rated} 人评）`,
                  人均成本: x.stats.cost_per_head == null ? '—' : yuan(x.stats.cost_per_head),
                  实际花费: x.spent == null ? '待填' : `${yuan(x.spent)}（预算 ${yuan(x.budget)}）`,
                  总结: x.summary || '—',
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
