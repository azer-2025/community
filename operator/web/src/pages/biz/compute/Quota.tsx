import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { BarChart } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, type StatusMap, Timeline } from '../kit';
import { type Ev, statusMap, timeline, useAct } from '../live';
import type { ItemRow, PricingOptions } from '../pricingKit';

interface BillLine {
  kind: string;
  name: string;
  amount: number;
  note: string;
}

interface QP {
  id: number;
  period: string;
  plan: string;
  issue_plan: string;
  fee: number;
  quota: number;
  extra: number;
  packs: { at: string; wan: number; amount: number }[];
  upgrades: { at: string; from: string; to: string; quota: number; amount: number; note: string }[];
  used: number;
  covered: number;
  cap: number;
  ratio: number | null;
  state: string;
  was_out: boolean;
  billable: Record<string, { in: number; out: number; amount: number; name: string }>;
  over_amount: number;
  degraded: number;
  daily: { day: string; tokens: number; over: number }[];
  billed_at: string | null;
  bill: BillLine[];
  amount: number;
  settlement: { id: number; no: string; status: string } | null;
}

interface Acc {
  id: number;
  no: string;
  name: string;
  kind: 'property' | 'developer';
  community: string | null;
  developer_id: number | null;
  plan: string;
  next_plan: string | null;
  created_at: string;
  current: QP | null;
}

interface AccDetail extends Acc {
  profiles: { agent: string; model: string; in: number; out: number; samples: number }[];
  history: QP[];
  events: Ev[];
}

const TONE = { normal: 'ok', warn: 'warn', overage: 'danger', degrade: 'danger', payg: 'soft' } as const;

/** 流程条上的位置：用完过、现在又恢复了的算「加量 / 升级恢复」 */
function stageOf(a: Acc): string {
  const q = a.current;
  if (!q || q.state === 'payg') return 'normal';
  if (q.state === 'overage' || q.state === 'degrade') return 'policy';
  if (q.was_out) return 'renew';
  return q.state;
}

const w = (v: number) => `${v.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 万`;

/** 套餐额度：每个客户本月用了多少（按真实对话记录算），过 80% 提醒，用完按套餐策略处理，加量 / 升级立即恢复，月底出账。 */
export default function Quota() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<PricingOptions>('/api/pricing/options'));
  const list = useLoad(() => api<Acc[]>('/api/pricing/accounts'));
  const plans = useLoad(() => api<{ rows: ItemRow[] }>('/api/pricing/items?kind=plan'));
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.quota_status, TONE);
  const stages: Stage[] = Object.entries(o.quota_stages).map(([value, label]) => ({ value, label }));
  const props = rows.filter((a) => a.kind === 'property');
  const state = (a: Acc) => a.current?.state ?? 'normal';
  return (
    <>
      <ListPage
        live
        title="套餐额度"
        sub="每个小区的物业订一个套餐，额度按小区里 AI 对话的真实用量扣；开发者按量计费。用到 80% 提醒，用完按套餐策略处理，加量包、升级立即恢复，降级下个月生效；每月 1 日出上个月的账单"
        stages={stages}
        stageOf={stageOf}
        flowTitle={`额度流程（${Number(o.period.slice(5))} 月）`}
        stats={[
          {
            label: '计费客户',
            value: rows.length,
            unit: '个',
            foot: `物业 ${props.length} · 开发者 ${rows.length - props.length}`,
          },
          {
            label: '本月已用',
            value: (rows.reduce((s, a) => s + (a.current?.used ?? 0), 0) / 10000).toFixed(2),
            unit: '亿 token',
            foot: '全部客户合计',
          },
          {
            label: '过 80% 待跟进',
            value: rows.filter((a) => state(a) === 'warn').length,
            unit: '个',
            foot: '建议买加量包或升级',
          },
          {
            label: '已用完',
            value: rows.filter((a) => ['overage', 'degrade'].includes(state(a))).length,
            unit: '个',
            foot: '按量计费中或已降级',
          },
        ]}
        before={
          <Card title="套餐" hint="改月费、额度到「产品与套餐定价」走调价流程" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>套餐</th>
                    <th className="r">月额度</th>
                    <th className="r">并发</th>
                    <th>用完后</th>
                    <th className="r">月费</th>
                    <th className="r">客户数</th>
                  </tr>
                </thead>
                <tbody>
                  {[...o.plan_order, 'payg'].map((k) => {
                    const it = plans.data?.rows.find((r) => r.code === k);
                    const p = o.plans[k];
                    return (
                      <tr key={k}>
                        <td className="cell-title">{p.name}</td>
                        <td className="r">{it ? w(it.values.quota) : k === 'payg' ? '按量' : '—'}</td>
                        <td className="r">{p.conc}</td>
                        <td>{o.plan_policy[p.policy]}</td>
                        <td className="r">
                          {it ? (it.values.fee ? `¥${it.values.fee.toLocaleString('zh-CN')}` : '免费') : '—'}
                        </td>
                        <td className="r">{rows.filter((a) => a.plan === k).length}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'property', label: '物业', filter: (a: Acc) => a.kind === 'property' },
          { value: 'developer', label: '开发者', filter: (a: Acc) => a.kind === 'developer' },
          {
            value: 'todo',
            label: '要跟进',
            filter: (a: Acc) => ['warn', 'overage', 'degrade'].includes(state(a)),
          },
        ]}
        search={(a) => `${a.no} ${a.name} ${a.community ?? ''}`}
        searchHint="搜客户、小区"
        rows={rows}
        onRow={(a) => setSp({ id: String(a.id) }, { replace: true })}
        columns={[
          {
            title: '客户',
            render: (a) => (
              <>
                <span className="cell-title">{a.name}</span>
                <span className="cell-sub">
                  <span className="mono">{a.no}</span> · {a.community ?? o.account_kinds[a.kind]}
                </span>
              </>
            ),
          },
          {
            title: '套餐',
            nowrap: true,
            render: (a) => (
              <>
                {o.plans[a.current?.plan ?? a.plan].name}
                {a.next_plan && <span className="cell-sub">下月起 {o.plans[a.next_plan].name}</span>}
              </>
            ),
          },
          {
            title: '本月已用 / 可用（万 token）',
            nowrap: true,
            render: (a) =>
              !a.current ? (
                '—'
              ) : a.current.state === 'payg' ? (
                <span className="sub">{a.current.used.toLocaleString('zh-CN')} · 按量</span>
              ) : (
                `${a.current.used.toLocaleString('zh-CN')} / ${a.current.cap.toLocaleString('zh-CN')}`
              ),
          },
          {
            title: '额度',
            render: (a) =>
              a.current && a.current.ratio != null ? (
                <Meter value={Math.min(a.current.ratio, 1)} warn={o.quota_warn} danger={1} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          {
            title: '本月超额 / 按量',
            render: (a) => (a.current?.over_amount ? `¥${a.current.over_amount}` : <span className="muted">—</span>),
            align: 'r',
            nowrap: true,
          },
          { title: '状态', render: (a) => <Status map={S} value={state(a)} /> },
        ]}
      />
      {open && (
        <AccountSheet id={open} o={o} S={S} onClose={() => setSp({}, { replace: true })} changed={list.reload} />
      )}
    </>
  );
}

function AccountSheet({
  id,
  o,
  S,
  onClose,
  changed,
}: {
  id: number;
  o: PricingOptions;
  S: StatusMap;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<AccDetail>(`/api/pricing/accounts/${id}`), [id]);
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const [modal, setModal] = useState<'pack' | 'plan' | null>(null);
  const a = d.data;
  const q = a?.current;
  const payg = q?.state === 'payg';
  return (
    <Sheet
      title={a?.name ?? '客户'}
      width={660}
      onClose={onClose}
      extra={q && <Status map={S} value={q.state} />}
      footer={(close) =>
        a && (
          <>
            {a.kind === 'developer' && a.developer_id && (
              <button className="btn" onClick={() => navigate(`/eco/developers?id=${a.developer_id}`)}>
                看开发者
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && q && !payg && (
              <>
                {['warn', 'overage', 'degrade'].includes(q.state) && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => act(`/api/pricing/accounts/${a.id}/remind`, {}, '已发短信和物业后台通知')}
                  >
                    发提醒
                  </button>
                )}
                <button className="btn" onClick={() => setModal('pack')}>
                  买加量包
                </button>
                <button className="btn primary" onClick={() => setModal('plan')}>
                  换套餐
                </button>
              </>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!a && !d.error && <Loading />}
      {a && q && (
        <>
          {!payg && (
            <Section title="走到哪一步">
              <FlowStrip
                stages={Object.entries(o.quota_stages).map(([value, label]) => ({ value, label }))}
                current={stageOf(a)}
                failed={q.state === 'degrade'}
              />
            </Section>
          )}
          <Section title={`${Number(q.period.slice(5))} 月用量`}>
            {q.ratio != null && (
              <div style={{ marginBottom: 14 }}>
                <Meter
                  value={Math.min(q.ratio, 1)}
                  warn={o.quota_warn}
                  danger={1}
                  text={`${(q.ratio * 100).toFixed(0)}% · 额度内 ${w(q.covered)} / ${w(q.cap)}`}
                />
              </div>
            )}
            <KV
              items={{
                套餐: `${o.plans[q.plan].name}${a.next_plan ? `（已预约 ${o.plans[a.next_plan].name}，下月起）` : ''}`,
                ...(payg
                  ? { 计费: `全部按量，标准价 × ${o.tier.developer}` }
                  : {
                      月额度: w(q.quota),
                      加量包: q.extra ? w(q.extra) : '无',
                      用完后: o.plan_policy[o.plans[q.plan].policy],
                    }),
                本月已用: `${w(q.used)} token`,
                ...(q.degraded ? { 降级后由本地小模型回答: `${w(q.degraded)} token，不另收费` } : {}),
                [payg ? '本月按量金额' : '超出部分金额']:
                  o.plans[q.plan].policy === 'degrade'
                    ? '不收费（超出后降级）'
                    : `¥${q.over_amount}（按每天当时的 Token 价）`,
                月费: q.fee ? `¥${q.fee.toLocaleString('zh-CN')}` : '免费',
              }}
            />
          </Section>
          {q.daily.length > 0 && (
            <Section title="每天用量（万 token）">
              <BarChart
                data={q.daily.map((x) => ({ label: x.day.slice(5), tokens: Math.round(x.tokens / 1000) / 10 }))}
                x="label"
                y="tokens"
                label="万 token"
                height={150}
                highlightLast
              />
            </Section>
          )}
          {Object.keys(q.billable).length > 0 && o.plans[q.plan].policy !== 'degrade' && (
            <Section title={payg ? '按量明细' : '超出额度的部分'}>
              <table className="table">
                <thead>
                  <tr>
                    <th>模型</th>
                    <th className="r">输入（万）</th>
                    <th className="r">输出（万）</th>
                    <th className="r">金额</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(q.billable).map(([k, b]) => (
                    <tr key={k}>
                      <td>{b.name}</td>
                      <td className="r">{(b.in / 10000).toFixed(1)}</td>
                      <td className="r">{(b.out / 10000).toFixed(1)}</td>
                      <td className="r">{b.amount ? `¥${b.amount}` : '不收费'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          {a.profiles.length > 0 && (
            <Section
              title="用量怎么算的"
              extra={<span className="muted small">每个智能体每轮对话的 Token，从对话样本按字数估</span>}
            >
              <table className="table">
                <thead>
                  <tr>
                    <th>智能体</th>
                    <th>模型</th>
                    <th className="r">每轮输入</th>
                    <th className="r">每轮输出</th>
                    <th className="r">样本轮数</th>
                  </tr>
                </thead>
                <tbody>
                  {a.profiles.map((p) => (
                    <tr key={p.agent}>
                      <td>{p.agent}</td>
                      <td className="sub">{p.model}</td>
                      <td className="r">{p.in.toLocaleString('zh-CN')}</td>
                      <td className="r">{p.out}</td>
                      <td className="r">{p.samples || <span className="muted">按平均</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted small mt">小区每天的用量 = 各智能体当天的对话轮数 × 每轮 Token。</p>
            </Section>
          )}
          {a.history.length > 0 && (
            <Section title="往期账单">
              {a.history.map((h) => (
                <Card key={h.period} title={`${h.period} · ${o.plans[h.plan].name}`} hint={`应收 ¥${h.amount}`} flush>
                  {h.bill.length ? (
                    <table className="table">
                      <tbody>
                        {h.bill.map((x) => (
                          <tr key={x.name}>
                            <td>
                              {x.name}
                              {x.note && <span className="cell-sub">{x.note}</span>}
                            </td>
                            <td className="r nowrap">¥{x.amount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="muted small" style={{ padding: '10px 18px' }}>
                      没有应收（用了 {w(h.used)} token）
                    </p>
                  )}
                  {h.settlement && (
                    <div style={{ padding: '8px 18px' }}>
                      <button className="link small" onClick={() => navigate(`/finance/settle?id=${h.settlement?.id}`)}>
                        结算单 {h.settlement.no}
                      </button>
                    </div>
                  )}
                </Card>
              ))}
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(a.events, (x) => dt(x))} />
          </Section>
        </>
      )}
      {a && q && modal === 'pack' && (
        <PackModal
          o={o}
          onClose={() => setModal(null)}
          onOk={(wan) => act(`/api/pricing/accounts/${a.id}/pack`, { wan }, `已加 ${wan} 万 token，本月有效`)}
        />
      )}
      {a && q && modal === 'plan' && (
        <PlanModal
          a={a}
          q={q}
          o={o}
          onClose={() => setModal(null)}
          onOk={(plan) => act(`/api/pricing/accounts/${a.id}/plan`, { plan }, '套餐已调整')}
        />
      )}
    </Sheet>
  );
}

function PackModal({
  o,
  onClose,
  onOk,
}: {
  o: PricingOptions;
  onClose: () => void;
  onOk: (wan: number) => Promise<unknown>;
}) {
  const [wan, setWan] = useState(o.pack_sizes[0]);
  return (
    <Modal
      title="买加量包"
      width={440}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              if ((await onOk(wan)) !== undefined) close();
            }}
          >
            买 ¥{(wan * o.pack_price).toFixed(2)}
          </button>
        </>
      )}
    >
      <Field label="加多少" help={`¥${o.pack_price} / 万 token，只在本月有效，随月账单收；用完降级的立即恢复`}>
        <select className="select" value={wan} onChange={(e) => setWan(Number(e.target.value))}>
          {o.pack_sizes.map((x) => (
            <option key={x} value={x}>
              {x.toLocaleString('zh-CN')} 万 token · ¥{(x * o.pack_price).toFixed(2)}
            </option>
          ))}
        </select>
      </Field>
    </Modal>
  );
}

function PlanModal({
  a,
  q,
  o,
  onClose,
  onOk,
}: {
  a: Acc;
  q: QP;
  o: PricingOptions;
  onClose: () => void;
  onOk: (plan: string) => Promise<unknown>;
}) {
  const [plan, setPlan] = useState(a.next_plan ? q.plan : (o.plan_order.find((k) => k !== q.plan) ?? q.plan));
  const cur = o.plan_order.indexOf(q.plan);
  const to = o.plan_order.indexOf(plan);
  const hint =
    plan === q.plan
      ? a.next_plan
        ? `取消降级预约，下月继续用${o.plans[q.plan].name}`
        : '已经是这个套餐'
      : to > cur
        ? '升级立即生效：本月额度换成新套餐的，月费按本月剩余天数补差'
        : `降级从下个月 1 日起生效，本月照常用${o.plans[q.plan].name}`;
  return (
    <Modal
      title={`给「${a.name}」换套餐`}
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={plan === q.plan && !a.next_plan}
            onClick={async () => {
              if ((await onOk(plan)) !== undefined) close();
            }}
          >
            确定
          </button>
        </>
      )}
    >
      <Field label="换到" help={hint}>
        <select className="select" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {o.plan_order.map((k) => (
            <option key={k} value={k}>
              {o.plans[k].name}
              {k === q.plan ? '（现在）' : ''}
            </option>
          ))}
        </select>
      </Field>
    </Modal>
  );
}
