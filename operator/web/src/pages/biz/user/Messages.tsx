import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Seg, Sheet, useAction, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, Status, Tag, Timeline, wan, yuan } from '../kit';
import { type Ev, FormButton, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

interface MsgOptions {
  status: Record<string, string>;
  stages: string[];
  kinds: Record<string, { name: string; hint: string; checks: string[]; counted: boolean; manual: boolean }>;
  checks: Record<string, string>;
  channels: Record<
    string,
    {
      name: string;
      open_name: string;
      per_min: number;
      window_h: number;
      cost: number;
      personal: boolean;
      fail: string;
    }
  >;
  task_channels: string[];
  audiences: Record<string, string>;
  sources: Record<string, string>;
  daily_max: number;
  weekly_max: number;
  week_days: number;
  quiet: [number, number];
  dup_days: number;
  voice_age: number;
  min_lead_min: number;
  max_chars: number;
  sms_chars: number;
  sms_sign: string;
  unsub_suffix: string;
  agent_days: number;
  marketing_approvers: string[];
  categories: string[];
  communities: { id: number; name: string }[];
  today: string;
}
interface Hit {
  rule: string;
  words: string[];
}
interface Est {
  audience: number;
  unit: string;
  unsub: number;
  voice: number;
  fallback: number;
  segments: number;
  cost: number;
  minutes: number;
  spill: string;
  check: { block: Hit[]; warn: Hit[] };
  text: string;
  invalid?: string;
}
interface Stats {
  planned: number;
  queued: number;
  blocked: number;
  sent: number;
  delivered: number;
  failed: number;
  opened: number;
  sim_delivered: number;
  unsub: number;
  cost: number;
  blocked_by: Record<string, number>;
  by_channel: Record<string, number>;
  failed_by: Record<string, number>;
  notes: Record<string, number>;
}
interface Task {
  id: number;
  no: string;
  title: string;
  kind: string;
  channel: string;
  audience: string;
  audience_category: string;
  community_id: number | null;
  building: number | null;
  audience_name: string;
  content: string;
  send_at: string;
  status: string;
  source: string;
  creator: string;
  reviewer: string;
  opinion: string;
  check: { block?: Hit[]; warn?: Hit[] };
  estimate: Partial<Est>;
  created_at: string;
  done_at: string | null;
  last_plan_at: string | null;
  stats: Stats;
}
interface Who {
  id: number;
  name: string;
  community: string;
  from_hub: boolean;
  channel: string;
  at: string;
  block: string;
}
interface Detail extends Task {
  text: string;
  blocked_list: Who[];
  events: Ev[];
}
interface Overview {
  month: string;
  reach: number;
  tasks: number;
  receipts: number;
  delivered: number;
  sim_delivered: number;
  opened: number;
  cost: number;
  blocked: Record<string, number>;
  blocked_30d: Record<string, number>;
  voice_30d: number;
  fallback_30d: number;
  unsubscribed: number;
}

const TONES = { draft: 'dim', review: 'solid', scheduled: 'soft', sending: 'warn', done: 'ok' } as const;
const KIND_TONE = { urgent: 'danger', notice: 'soft', marketing: 'warn', service: 'dim' } as const;
const ratio = (a: number, b: number) => (b ? a / b : null);
const sum = (o: Record<string, number>) => Object.values(o).reduce((s, v) => s + v, 0);

/** 北京时间的日期和钟点（接口给的是 UTC） */
function cnParts(iso: string): [string, string] {
  const s = new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString();
  return [s.slice(0, 10), s.slice(11, 16)];
}

/** 消息触达：通知、提醒、营销按人群从居民账户里圈人发出；先审核再排期，发送那一刻逐人过频控。 */
export default function Messages() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const [src, setSrc] = useState<'manual' | 'system' | 'all'>('manual');
  const [form, setForm] = useState<Task | 'new' | null>(null);
  const opts = useLoad(() => api<MsgOptions>('/api/messages/options'));
  const list = useLoad(() => api<Task[]>('/api/messages/tasks'));
  const ov = useLoad(() => api<Overview>('/api/messages/overview'));
  const reload = () => {
    list.reload();
    ov.reload();
  };
  const { act } = useAct(reload);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const all = list.data;
  const rows = all.filter((r) => src === 'all' || (src === 'manual') === (r.source === 'manual'));
  const S = statusMap(o.status, TONES);
  const x = ov.data;
  const top = x
    ? Object.entries(x.blocked)
        .filter(([, v]) => v)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, v]) => `${o.checks[k]} ${v}`)
        .join(' · ')
    : '';
  return (
    <>
      <ListPage
        title="消息触达"
        live
        sub={`停水停电通知、服务提醒、营销活动按条件从居民账户里圈人发出；每条先审核再排期，营销类要管理员审批；发送那一刻逐人过频控，拦下的记原因`}
        actions={
          me.can_write && (
            <>
              <FormButton
                label="登记退订"
                title="客服登记：退订 / 恢复营销消息"
                hint="居民来电或到前台要求不再收营销消息时登记；从登记那一刻起，营销类消息发到他都会被拦下。通知和紧急消息照常发。"
                fields={[
                  { key: 'resident_no', label: '居民编号（如 JM000123）' },
                  {
                    key: 'action',
                    label: '要求',
                    type: 'select',
                    options: [
                      ['off', '退订营销消息'],
                      ['on', '恢复接收营销消息'],
                    ],
                  },
                  { key: 'note', label: '怎么要求的（如：来电、到物业前台）' },
                ]}
                onOk={(v) =>
                  act(
                    '/api/messages/prefs',
                    { resident_no: v.resident_no, marketing: v.action === 'on', note: v.note },
                    '已登记',
                  )
                }
              />
              <button className="btn primary" onClick={() => setForm('new')}>
                <Plus size={16} /> 新建触达
              </button>
            </>
          )
        }
        stages={stagesOf(o.status, o.stages)}
        stageOf={(r) => r.status}
        flowTitle="触达流程"
        stats={[
          {
            label: '本月触达',
            value: x ? wan(x.reach) : '—',
            unit: '人次',
            foot: x ? `${x.tasks} 个任务 · 短信语音费 ${yuan(x.cost)}` : '',
          },
          {
            label: '送达率',
            value: x ? pct(ratio(x.delivered, x.receipts)) : '—',
            foot: x ? `已回执 ${x.receipts.toLocaleString('zh-CN')} 条，不含小区大屏` : '',
          },
          {
            label: '打开率',
            value: x ? pct(ratio(x.opened, x.sim_delivered)) : '—',
            foot: '只统计模拟居民；居民端真实居民不编造打开',
          },
          {
            label: '本月被频控拦下',
            value: x ? sum(x.blocked).toLocaleString('zh-CN') : '—',
            unit: '条',
            foot: top || '没有被拦下的',
          },
        ]}
        before={<Rules o={o} x={x} />}
        toolbar={
          <Seg
            value={src}
            onChange={setSrc}
            items={[
              { value: 'manual', label: '运营发起', count: all.filter((r) => r.source === 'manual').length },
              { value: 'system', label: '系统触发', count: all.filter((r) => r.source !== 'manual').length },
              { value: 'all', label: '全部' },
            ]}
          />
        }
        tabs={[
          { value: 'all', label: '全部渠道' },
          ...o.task_channels.map((c) => ({
            value: c,
            label: o.channels[c].name,
            filter: (r: Task) => r.channel === c,
          })),
        ]}
        search={(r) => `${r.no} ${r.title} ${r.audience_name} ${r.creator}`}
        searchHint="搜标题、人群、创建人"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '触达任务',
            render: (r) => (
              <>
                <span className="cell-title">{r.title}</span>
                <span className="cell-sub">
                  {o.kinds[r.kind].name} · {o.channels[r.channel].name}
                  {r.source !== 'manual' && ` · ${o.sources[r.source]}`}
                </span>
              </>
            ),
          },
          {
            title: '目标人群',
            render: (r) => {
              const n = r.stats.planned || r.estimate.audience;
              return (
                <>
                  {r.audience_name}
                  <span className="cell-sub">
                    {n == null ? '—' : `${n.toLocaleString('zh-CN')} ${r.channel === 'screen' ? '块屏' : '人'}`}
                    {r.stats.planned ? '' : '（预估）'}
                  </span>
                </>
              );
            },
          },
          { title: '发送时间', render: (r) => dt(r.send_at), nowrap: true },
          {
            title: '送达率',
            render: (r) => {
              // 和页头一样按「已回执」算；发出了但回执还没回来的（智能体问候要等居民打开）单列
              const back = r.stats.delivered + r.stats.failed;
              const wait = r.stats.sent - back;
              return back ? (
                <>
                  <Meter value={r.stats.delivered} max={back} />
                  {wait > 0 && <span className="cell-sub">等回执 {wait.toLocaleString('zh-CN')}</span>}
                </>
              ) : (
                <span className="muted">{wait > 0 ? `等回执 ${wait.toLocaleString('zh-CN')}` : '—'}</span>
              );
            },
          },
          {
            title: '打开率',
            render: (r) =>
              r.stats.sim_delivered ? (
                <Meter value={r.stats.opened} max={r.stats.sim_delivered} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          {
            title: '拦下',
            align: 'r',
            render: (r) =>
              r.stats.blocked ? (
                <span className="num danger-text">{r.stats.blocked}</span>
              ) : (
                <span className="muted">{r.stats.planned ? 0 : '—'}</span>
              ),
          },
          { title: '状态', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && (
        <TaskSheet
          id={open}
          o={o}
          onClose={() => setOpen(null)}
          changed={reload}
          onEdit={(t) => {
            setOpen(null);
            setForm(t);
          }}
        />
      )}
      {form && (
        <TaskForm
          o={o}
          task={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          saved={(id) => {
            reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

/** 频控规则：口径来自后端，带近 30 天每条规则拦下 / 改发的条数 */
function Rules({ o, x }: { o: MsgOptions; x?: Overview | null }) {
  const b = x?.blocked_30d;
  const free = Object.values(o.kinds)
    .filter((k) => !k.checks.length)
    .map((k) => k.name)
    .join('、');
  const items: [string, string, string][] = [
    [
      `每人每天最多 ${o.daily_max} 条`,
      `营销类每人近 ${o.week_days} 天最多 ${o.weekly_max} 条；同样内容 ${o.dup_days} 天内不重发；${free}不受限`,
      b ? `近 30 天拦下 ${b.daily + b.weekly + b.dup} 条（每天 ${b.daily} · 每周 ${b.weekly} · 重复 ${b.dup}）` : '',
    ],
    [
      `夜间 ${o.quiet[0]}:00-${o.quiet[1]}:00 不发`,
      `按每个人排到的发送时刻算，拖进夜间的也拦；${free}除外`,
      b ? `近 30 天拦下 ${b.night} 条` : '',
    ],
    [
      `${o.voice_age} 岁以上老人改语音`,
      '短信、App 推送改为智能音箱语音播报；没用过 App 的 App 推送改发短信',
      x ? `近 30 天改语音 ${x.voice_30d} 条 · 改短信 ${x.fallback_30d} 条` : '',
    ],
    [
      '退订后不再发营销',
      `短信回 TD、App 里关闭或客服登记；营销短信末尾自动加「${o.unsub_suffix}」`,
      b && x ? `已退订 ${x.unsubscribed} 人 · 近 30 天拦下 ${b.unsub} 条` : '',
    ],
  ];
  return (
    <Card title="频控规则" hint="发送那一刻逐人判断，按顺序命中第一条就拦下并记原因；系统自动发的消息同样适用">
      <div className="grid g4">
        {items.map(([t, d, n]) => (
          <div key={t}>
            <b>{t}</b>
            <div className="muted small">{d}</div>
            {n && (
              <div className="small" style={{ marginTop: 6 }}>
                {n}
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

function canReview(o: MsgOptions, t: Task, me: { role: string; name: string; can_write: boolean }) {
  if (!me.can_write) return '';
  if (t.kind === 'marketing' && !o.marketing_approvers.includes(me.role)) return '营销推广等管理员审批';
  if (t.creator === me.name && me.role !== 'admin') return '自己建的任务要其他同事审核';
  return 'ok';
}

function TaskSheet({
  id,
  o,
  onClose,
  changed,
  onEdit,
}: {
  id: number;
  o: MsgOptions;
  onClose: () => void;
  changed: () => void;
  onEdit: (t: Task) => void;
}) {
  const { me } = useSession();
  const d = useLoad(() => api<Detail>(`/api/messages/tasks/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [reviewing, setReviewing] = useState(false);
  const x = d.data;
  const path = (a: string) => `/api/messages/tasks/${id}/${a}`;
  const can = me.can_write;
  const review = x ? canReview(o, x, me) : '';
  const s = x?.stats;
  const est = x?.estimate;
  const ch = x ? o.channels[x.channel] : null;
  return (
    <Sheet
      title={x?.title ?? '触达任务'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.status === 'draft' && x.source === 'manual' && (
              <>
                <button className="btn" onClick={() => onEdit(x)}>
                  编辑
                </button>
                <button className="btn primary" onClick={() => act(path('submit'), {}, '已提交审核')}>
                  提交审核
                </button>
              </>
            )}
            {x.status === 'review' && review === 'ok' && (
              <button className="btn primary" onClick={() => setReviewing(true)}>
                审核
              </button>
            )}
            {can && x.status === 'scheduled' && new Date(x.send_at).getTime() > Date.now() && (
              <ReasonButton
                label="撤回"
                title="撤回排期"
                text="撤回后回到草稿，不会发送；改好后要重新提交审核。"
                need="撤回原因"
                danger
                onOk={(r) => act(path('withdraw'), { note: r }, '已撤回，未发送')}
              />
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x || !s || !ch ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stagesOf(o.status, o.stages)} current={x.status} />
            {x.status === 'draft' && x.opinion && <div className="notice-bar danger mt">审核退回：{x.opinion}</div>}
            {x.status === 'review' && review && review !== 'ok' && <div className="notice-bar mt">{review}</div>}
            {x.status === 'scheduled' && (
              <div className="notice-bar mt">{dt(x.send_at)} 到点自动开始发送，开始前可以撤回</div>
            )}
            {x.source !== 'manual' && (
              <div className="notice-bar mt">
                {`${o.sources[x.source]}：系统自动发送，不走审批，${x.reviewer}；按「${o.kinds[x.kind].name}」过频控，被拦下的只是没收到这条消息，业务照常`}
              </div>
            )}
          </Section>
          <Section title="发送内容" extra={<span className="muted small">居民实际收到的文字</span>}>
            <div className="notice-bar">{x.text}</div>
            <div className="mt">
              <KV
                items={{
                  类型: <Tag tone={KIND_TONE[x.kind as keyof typeof KIND_TONE]}>{o.kinds[x.kind].name}</Tag>,
                  渠道: ch.name,
                  目标人群: x.audience_name,
                  发送时间: dt(x.send_at),
                  创建人: `${x.creator} · ${dt(x.created_at)}`,
                  审核: x.reviewer ? `${x.reviewer}${x.opinion ? `：${x.opinion}` : ''}` : '—',
                  编号: x.no,
                }}
              />
            </div>
          </Section>
          {!!(x.check.block?.length || x.check.warn?.length) && (
            <Section title="敏感词检查">
              <Hits check={x.check} />
            </Section>
          )}
          {['draft', 'review', 'scheduled'].includes(x.status) && est?.audience != null && (
            <Section
              title="发送前预估"
              extra={<span className="muted small">按提交时的受众，发送时按那一刻重新圈人</span>}
            >
              <EstKV o={o} e={est as Est} channel={x.channel} kind={x.kind} />
            </Section>
          )}
          {['sending', 'done'].includes(x.status) && (
            <Section
              title="发送结果"
              extra={
                <span className="muted small">
                  {x.status === 'done' ? `回执已截止（${dt(x.done_at)}）` : `回执统计到发完后 ${ch.window_h} 小时`}
                </span>
              }
            >
              <KV
                items={{
                  圈到: `${s.planned.toLocaleString('zh-CN')} ${x.channel === 'screen' ? '块屏' : '人'}${s.queued ? `，还有 ${s.queued} 个没排到` : ''}`,
                  频控拦下: s.blocked
                    ? Object.entries(s.blocked_by)
                        .filter(([, v]) => v)
                        .map(([k, v]) => `${o.checks[k]} ${v}`)
                        .join('、')
                    : '0',
                  实际发出: s.sent
                    ? Object.entries(s.by_channel)
                        .map(([k, v]) => `${o.channels[k].name} ${v.toLocaleString('zh-CN')}`)
                        .join(' · ')
                    : '0',
                  ...(Object.keys(s.notes).length
                    ? {
                        改发: Object.entries(s.notes)
                          .map(([k, v]) => `${k} ${v}`)
                          .join('、'),
                      }
                    : {}),
                  送达: s.sent ? <Meter value={s.delivered} max={s.sent} text={`${s.delivered} / ${s.sent}`} /> : '—',
                  ...(s.sent - s.delivered - s.failed
                    ? {
                        等回执: `${s.sent - s.delivered - s.failed}${
                          x.channel === 'agent'
                            ? `（居民 ${o.agent_days} 天内打开生活助手才弹出，按打开记录补回执）`
                            : '（回执还没回来）'
                        }`,
                      }
                    : {}),
                  送达失败: s.failed
                    ? Object.entries(s.failed_by)
                        .map(([k, v]) => `${o.channels[k].name} ${v}（${o.channels[k].fail}）`)
                        .join('、')
                    : '0',
                  ...(ch.personal
                    ? {
                        打开: s.sim_delivered ? (
                          <Meter value={s.opened} max={s.sim_delivered} text={`${s.opened} / ${s.sim_delivered}`} />
                        ) : (
                          '—'
                        ),
                      }
                    : {}),
                  ...(x.kind === 'marketing' ? { 退订: `${s.unsub} 人` } : {}),
                  费用: s.cost ? yuan(s.cost) : '—',
                }}
              />
              {ch.personal && (
                <p className="muted small mt">
                  打开率只算模拟居民（送达后按渠道经验比例模拟「{ch.open_name || '打开'}
                  」）；居民端真实居民只记送达回执。
                </p>
              )}
            </Section>
          )}
          {!!x.blocked_list.length && (
            <Section
              title="被拦下的人"
              extra={
                <span className="muted small">{s.blocked > 20 ? `前 20 / 共 ${s.blocked}` : `共 ${s.blocked}`}</span>
              }
            >
              <WhoTable o={o} rows={x.blocked_list} />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {reviewing && x && <ReviewModal o={o} t={x} onClose={() => setReviewing(false)} act={act} path={path} />}
    </Sheet>
  );
}

function WhoTable({ o, rows }: { o: MsgOptions; rows: Who[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>居民</th>
            <th>小区</th>
            <th>排到的发送时刻</th>
            <th>拦下原因</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => (
            <tr key={w.id}>
              <td>
                {w.name}
                {w.from_hub && (
                  <>
                    {' '}
                    <Tag tone="soft">居民端</Tag>
                  </>
                )}
              </td>
              <td>{w.community}</td>
              <td className="nowrap">{dt(w.at)}</td>
              <td>
                <Tag tone={w.block === 'unsub' ? 'dim' : 'warn'}>{o.checks[w.block]}</Tag>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Hits({ check }: { check: { block?: Hit[]; warn?: Hit[] } }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      {check.block?.map((h) => (
        <div key={h.rule} className="notice-bar danger">
          不能发：{h.rule}「{h.words.join('、')}」
        </div>
      ))}
      {check.warn?.map((h) => (
        <div key={h.rule} className="notice-bar">
          警告：{h.rule}「{h.words.join('、')}」，审核通过要写理由
        </div>
      ))}
    </div>
  );
}

function EstKV({ o, e, channel, kind }: { o: MsgOptions; e: Est; channel: string; kind: string }) {
  if (channel === 'screen')
    return (
      <KV
        items={{
          播出: `${e.audience} 个小区的大屏`,
          频控: kind === 'urgent' ? '紧急通知不受频控' : '大屏不针对个人，只看夜间时段',
        }}
      />
    );
  return (
    <KV
      items={{
        圈到: `${e.audience.toLocaleString('zh-CN')} 人`,
        ...(kind === 'marketing' ? { 已退订营销: `${e.unsub} 人（会被拦下）` } : {}),
        ...(e.voice ? { 老人改语音: `${e.voice} 人（${o.voice_age} 岁以上）` } : {}),
        ...(e.fallback ? { 改发短信: `${e.fallback} 人（没用过 App）` } : {}),
        ...(e.segments ? { 短信: `每人 ${e.segments} 条（${o.sms_chars} 字一条，含签名）` } : {}),
        预计费用: e.cost ? yuan(e.cost) : '不花钱',
        发送时长: e.minutes ? `约 ${e.minutes} 分钟（每分钟 ${o.channels[channel].per_min} 条）` : '同时发出',
        ...(e.spill ? { 注意: <span className="danger-text">{e.spill}</span> } : {}),
      }}
    />
  );
}

function ReviewModal({
  o,
  t,
  onClose,
  act,
  path,
}: {
  o: MsgOptions;
  t: Detail;
  onClose: () => void;
  act: (path: string, json?: object, ok?: string) => Promise<unknown>;
  path: (a: string) => string;
}) {
  const [ok, setOk] = useState<'yes' | 'no'>('yes');
  const [note, setNote] = useState('');
  const warn = !!t.check.warn?.length;
  const need = ok === 'no' || warn;
  return (
    <Modal
      title={`审核：${t.title}`}
      width={600}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className={`btn ${ok === 'yes' ? 'primary' : 'danger'}`}
            disabled={need && !note.trim()}
            onClick={async () => {
              const r = await act(
                path('decide'),
                { ok: ok === 'yes', note },
                ok === 'yes' ? '已通过，到点自动发送' : '已退回草稿',
              );
              if (r !== undefined) close();
            }}
          >
            {ok === 'yes' ? '审核通过' : '退回修改'}
          </button>
        </>
      )}
    >
      <div className="notice-bar">{t.text}</div>
      <div className="mt">
        <KV
          items={{
            类型: o.kinds[t.kind].name,
            渠道: o.channels[t.channel].name,
            目标人群: t.audience_name,
            发送时间: dt(t.send_at),
            创建人: t.creator,
          }}
        />
      </div>
      {!!(t.check.block?.length || t.check.warn?.length) && (
        <div className="mt">
          <Hits check={t.check} />
        </div>
      )}
      {t.estimate.audience != null && (
        <div className="mt">
          <EstKV o={o} e={t.estimate as Est} channel={t.channel} kind={t.kind} />
        </div>
      )}
      <div className="form-grid mt">
        <Field label="审核结论" full>
          <Seg
            value={ok}
            onChange={setOk}
            items={[
              { value: 'yes', label: '通过，按时发送' },
              { value: 'no', label: '退回修改' },
            ]}
          />
        </Field>
        <Field
          label={ok === 'no' ? '退回意见' : warn ? '通过理由（有警告，必填）' : '意见（选填）'}
          required={need}
          full
        >
          <textarea className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

const EMPTY = {
  title: '',
  kind: 'notice',
  channel: 'app',
  audience: 'bound',
  audience_category: '',
  community_id: '',
  building: '',
  date: '',
  clock: '10:00',
  content: '',
};

function TaskForm({
  o,
  task,
  onClose,
  saved,
}: {
  o: MsgOptions;
  task: Task | null;
  onClose: () => void;
  saved: (id: number) => void;
}) {
  const { run } = useAction();
  const [v, setV] = useState(() => {
    if (!task) {
      const d = new Date(`${o.today}T00:00:00Z`);
      return { ...EMPTY, date: new Date(d.getTime() + 86400e3).toISOString().slice(0, 10) };
    }
    const [date, clock] = cnParts(task.send_at);
    return {
      title: task.title,
      kind: task.kind,
      channel: task.channel,
      audience: task.audience,
      audience_category: task.audience_category,
      community_id: task.community_id ? String(task.community_id) : '',
      building: task.building ? String(task.building) : '',
      date,
      clock,
      content: task.content,
    };
  });
  const [est, setEst] = useState<Est | null>(null);
  const [err, setErr] = useState('');
  const set = (k: keyof typeof EMPTY, x: string) => {
    const n = { ...v, [k]: x };
    if (k === 'channel' && x === 'screen') n.audience = 'all';
    if (k === 'kind' && x === 'marketing' && n.channel === 'screen') n.channel = 'app';
    setV(n);
  };
  const body = {
    title: v.title.trim() || '预估',
    kind: v.kind,
    channel: v.channel,
    audience: v.audience,
    audience_category: v.audience === 'category_90d' ? v.audience_category || o.categories[0] : '',
    community_id: v.community_id ? Number(v.community_id) : null,
    building: v.audience === 'building' && v.building ? Number(v.building) : null,
    content: v.content.trim() || '预估',
    send_at: `${v.date}T${v.clock}:00+08:00`,
  };
  const key = JSON.stringify(body);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在表单内容变化时重新预估
  useEffect(() => {
    if (!v.date || !v.clock) return;
    const t = setTimeout(() => {
      api<Est>('/api/messages/estimate', { method: 'POST', json: body })
        .then((r) => {
          setEst(r);
          setErr('');
        })
        .catch((e) => setErr(String(e.message ?? e)));
    }, 300);
    return () => clearTimeout(t);
  }, [key]);
  const ch = o.channels[v.channel];
  const night = (() => {
    const h = Number(v.clock.slice(0, 2));
    return h >= o.quiet[0] || h < o.quiet[1];
  })();
  return (
    <Modal
      title={task ? `编辑：${task.title}` : '新建触达'}
      width={640}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!v.title.trim() || !v.content.trim()}
            onClick={async () => {
              const json = { ...body, title: v.title.trim(), content: v.content.trim() };
              const r = task
                ? await run(
                    () => api(`/api/messages/tasks/${task.id}`, { method: 'PUT', json }).then(() => ({ id: task.id })),
                    '已保存',
                  )
                : await run(
                    () => api<{ id: number }>('/api/messages/tasks', { method: 'POST', json }),
                    '已存为草稿，提交审核后才会发送',
                  );
              if (r !== undefined) {
                close();
                saved(r.id);
              }
            }}
          >
            存为草稿
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="标题" required full htmlFor="m-title">
          <input id="m-title" className="input" value={v.title} onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="类型" required htmlFor="m-kind" help={o.kinds[v.kind].hint}>
          <select id="m-kind" className="select" value={v.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(o.kinds)
              .filter(([, k]) => k.manual)
              .map(([k, x]) => (
                <option key={k} value={k}>
                  {x.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="渠道" required htmlFor="m-ch">
          <select id="m-ch" className="select" value={v.channel} onChange={(e) => set('channel', e.target.value)}>
            {o.task_channels
              .filter((c) => !(v.kind === 'marketing' && c === 'screen'))
              .map((c) => (
                <option key={c} value={c}>
                  {o.channels[c].name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="目标人群" required htmlFor="m-aud">
          <select
            id="m-aud"
            className="select"
            value={v.audience}
            disabled={v.channel === 'screen'}
            onChange={(e) => set('audience', e.target.value)}
          >
            {Object.entries(o.audiences).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="小区" required={v.audience === 'building'} htmlFor="m-comm">
          <select
            id="m-comm"
            className="select"
            value={v.community_id}
            onChange={(e) => set('community_id', e.target.value)}
          >
            <option value="">全部小区</option>
            {o.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {v.audience === 'building' && (
          <Field label="第几栋" required htmlFor="m-bld">
            <input
              id="m-bld"
              className="input"
              type="number"
              min={1}
              value={v.building}
              onChange={(e) => set('building', e.target.value)}
            />
          </Field>
        )}
        {v.audience === 'category_90d' && (
          <Field label="按哪个品类圈人" required htmlFor="m-cat">
            <select
              id="m-cat"
              className="select"
              value={v.audience_category || o.categories[0]}
              onChange={(e) => set('audience_category', e.target.value)}
            >
              {o.categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label="发送日期" required htmlFor="m-date">
          <input
            id="m-date"
            type="date"
            className="input"
            value={v.date}
            onChange={(e) => set('date', e.target.value)}
          />
        </Field>
        <Field
          label="发送时间（北京时间）"
          required
          htmlFor="m-clock"
          help={
            night
              ? v.kind === 'urgent'
                ? '夜间时段，紧急通知可以发'
                : `${o.quiet[0]}:00-${o.quiet[1]}:00 夜间免打扰，只有紧急通知能排在这个时间`
              : v.kind === 'urgent'
                ? '紧急通知审核通过就能发'
                : `至少在提交后 ${o.min_lead_min} 分钟，留出审核时间`
          }
        >
          <input
            id="m-clock"
            type="time"
            className="input"
            value={v.clock}
            onChange={(e) => set('clock', e.target.value)}
          />
        </Field>
        <Field
          label="内容"
          required
          full
          htmlFor="m-content"
          help={`${v.content.length} / ${o.max_chars} 字${v.channel === 'sms' ? `；短信自动加签名「${o.sms_sign}」${v.kind === 'marketing' ? `，营销短信末尾加「${o.unsub_suffix}」` : ''}` : ''}`}
        >
          <textarea
            id="m-content"
            className="textarea"
            rows={3}
            maxLength={o.max_chars}
            value={v.content}
            onChange={(e) => set('content', e.target.value)}
          />
        </Field>
      </div>
      <div
        className={`notice-bar mt${err || est?.invalid || est?.check.block.length || est?.audience === 0 ? ' danger' : ''}`}
      >
        {err ? (
          err
        ) : est ? (
          <div className="stack" style={{ gap: 6 }}>
            <div>
              {v.channel === 'screen' ? (
                <>
                  在 <b>{est.audience}</b> 个小区的大屏上播出（不针对个人，不过个人频控）
                </>
              ) : (
                <>
                  按此刻的条件能圈到 <b>{est.audience.toLocaleString('zh-CN')}</b> 人
                  {v.kind === 'marketing' && `，其中已退订营销 ${est.unsub} 人会被拦下`}
                  {est.voice ? `；${o.voice_age} 岁以上 ${est.voice} 人改语音` : ''}
                  {est.fallback ? `；没用过 App 的 ${est.fallback} 人改发短信` : ''}
                  {est.cost ? `；预计费用 ${yuan(est.cost)}` : ''}
                  {est.minutes ? `；按${ch.name}每分钟 ${ch.per_min} 条约 ${est.minutes} 分钟发完` : ''}。
                </>
              )}
            </div>
            {!est.audience && <div>按这个条件一个人都圈不到，换个条件才能提交</div>}
            {est.spill && <div>{est.spill}</div>}
            {est.invalid && <div>{est.invalid}</div>}
            {est.check.block.map((h) => (
              <div key={h.rule}>
                命中敏感词：{h.rule}「{h.words.join('、')}」，改了才能提交
              </div>
            ))}
            {est.check.warn.map((h) => (
              <div key={h.rule}>
                警告：{h.rule}「{h.words.join('、')}」，审核通过要写理由
              </div>
            ))}
          </div>
        ) : (
          '填好后自动预估'
        )}
      </div>
      {v.channel === 'sms' && v.content.trim() && est && (
        <p className="muted small mt">
          短信预览：{est.text}（{est.text.length} 字，每人 {Math.max(1, Math.ceil(est.text.length / o.sms_chars))} 条）
        </p>
      )}
    </Modal>
  );
}
