import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

export interface MarketOptions {
  levels: Record<
    string,
    { name: string; price: number; days: number; discount: number; categories: string[]; rule: string }
  >;
  member_sources: Record<string, string>;
  elder_age: number;
  remind_days: number;
  grace_days: number;
  elder_party: string;
  promo_kinds: Record<string, string>;
  promo_status: Record<string, string>;
  promo_stages: string[];
  audiences: Record<string, string>;
  coupon_status: Record<string, string>;
  coupon_days: number;
  trial_days: number;
  discount_by: Record<string, string>;
  categories: string[];
  event_status: Record<string, string>;
  event_stages: string[];
  checklist: Record<string, { name: string; required: boolean }>;
  signup_status: Record<string, string>;
  min_lead_days: number;
  signup_close_hours: number;
  communities: { id: number; name: string }[];
  providers: { id: number; name: string; category: string; communities: number[] }[];
  today: string;
}
interface Estimate {
  audience: number;
  claim_rate: number;
  use_rate: number;
  basis: string;
  uses: number;
  avg_order: number;
  per_use: number;
  cost: number;
  gmv: number;
  over_budget: boolean;
}
interface PromoStats {
  pushed: number;
  claimed: number;
  used: number;
  orders: number;
  claim_rate: number;
  use_rate: number;
  cost: number;
  gmv: number;
  first_orders: number;
  roi: number | null;
  budget_left: number;
  trials?: number;
  converted?: number;
}
interface Promo {
  id: number;
  no: string;
  name: string;
  kind: string;
  rule: string;
  audience_name: string;
  community: string;
  budget: number;
  start_on: string;
  end_on: string;
  status: string;
  estimate: Estimate;
  note: string;
  opinion: string;
  stop_reason: string;
  review_note: string;
  proposer: string;
  decided_by: string;
  created_at: string;
  stats: PromoStats | null;
}
interface PromoDetail extends Promo {
  coupons: Record<string, number>;
  events: Ev[];
}
interface Seg {
  id: number;
  level: string;
  name: string;
  source: string;
  price: number;
  start_on: string;
  end_on: string;
  auto_renew: boolean;
  renew_fails: number;
  ended: string;
  resident_id?: number;
  resident?: string;
}
interface MemberSummary {
  levels: Record<string, number>;
  trial: number;
  total: number;
  paid_rate: number;
  revenue_month: number;
  new_month: number;
  due: Seg[];
  renew: { ended: number; auto: number; renewed: number; expired: number; grace: number };
  elder_month: { orders: number; people: number; amount: number };
  claims: { id: number; no: string; period: string; amount: number; status: string; source: string }[];
  log: { at: string; actor: string; action: string; note: string; resident: string }[];
}

const TONES = {
  plan: 'soft',
  approve: 'warn',
  issue: 'solid',
  redeem: 'solid',
  review: 'warn',
  done: 'ok',
  rejected: 'dim',
} as const;

/** 会员营销：会员等级、续费、银发关怀补贴；营销券从策划（按受众真实圈人、按历史估算）到审批、发放、核销、复盘。 */
export default function Members() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<MarketOptions>('/api/market/options'));
  const list = useLoad(() => api<Promo[]>('/api/market/promos'));
  const mem = useLoad(() => api<MemberSummary>('/api/market/members'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.promo_status, TONES);
  const m = mem.data;
  const live = rows.filter((r) => r.stats);
  const used = live.reduce((s, r) => s + (r.stats?.used ?? 0), 0);
  const claimed = live.filter((r) => r.kind !== 'trial').reduce((s, r) => s + (r.stats?.claimed ?? 0), 0);
  const cost = live.reduce((s, r) => s + (r.stats?.cost ?? 0), 0);
  const gmv = live.reduce((s, r) => s + (r.stats?.gmv ?? 0), 0);
  return (
    <>
      <ListPage
        title="会员营销"
        live
        sub="银卡 / 金卡要实名后开通，银发关怀民政补贴；营销券先按受众圈人、按同类券历史估算，管理员审批后开始日推送，会员折扣和券不叠加取优惠大的"
        actions={<NewPromo o={o} done={list.reload} />}
        stages={stagesOf(o.promo_status, o.promo_stages)}
        stageOf={(r) => r.status}
        flowTitle="营销券流程"
        stats={[
          {
            label: '付费会员',
            value: m ? m.levels.silver + m.levels.gold : '—',
            unit: '人',
            foot: m
              ? `银卡 ${m.levels.silver} · 金卡 ${m.levels.gold}（含体验 ${m.trial}）· 占 ${pct(m.paid_rate)}`
              : '',
          },
          {
            label: '本月会员收入',
            value: m ? yuan(m.revenue_month) : '—',
            foot: m ? `新开通 ${m.new_month} 人，含续费、升级补差` : '',
          },
          {
            label: '券核销',
            value: `${used}`,
            unit: '张',
            foot: `已领 ${claimed} 张，核销率 ${pct(claimed ? used / claimed : null)}`,
          },
          {
            label: '券带来的流水',
            value: yuan(gmv),
            foot: `优惠花掉 ${yuan(cost)}，ROI ${cost ? (gmv / cost).toFixed(1) : '—'}`,
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'todo', label: '要处理', filter: (r) => ['plan', 'approve', 'review'].includes(r.status) },
          { value: 'live', label: '进行中', filter: (r) => ['issue', 'redeem'].includes(r.status) },
          { value: 'done', label: '已复盘', filter: (r) => r.status === 'done' },
        ]}
        search={(r) => `${r.no} ${r.name} ${r.audience_name} ${r.community}`}
        searchHint="搜活动名、受众、小区"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '活动 / 券',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">{r.rule}</span>
              </>
            ),
          },
          {
            title: '面向',
            render: (r) => (
              <>
                {r.audience_name}
                <span className="cell-sub">{r.community}</span>
              </>
            ),
          },
          {
            title: '时间',
            render: (r) => (
              <span className="sub">
                {r.start_on.slice(5)} ~ {r.end_on.slice(5)}
              </span>
            ),
            nowrap: true,
          },
          { title: '预算', render: (r) => yuan(r.budget), align: 'r' },
          {
            title: '推送 / 领 / 用',
            render: (r) =>
              r.stats ? (
                <span className="num">
                  {r.stats.pushed} / {r.stats.claimed} / {r.stats.used}
                </span>
              ) : (
                <span className="muted">预计 {r.estimate.audience} 人</span>
              ),
            align: 'r',
            nowrap: true,
          },
          {
            title: '花掉',
            render: (r) =>
              r.stats ? yuan(r.stats.cost) : <span className="muted">≈{yuan(Math.round(r.estimate.cost))}</span>,
            align: 'r',
          },
          { title: '环节', render: (r) => <Status map={S} value={r.status} /> },
        ]}
        after={m && <MemberCards o={o} m={m} />}
      />
      {open && <PromoSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
    </>
  );
}

function MemberCards({ o, m }: { o: MarketOptions; m: MemberSummary }) {
  const navigate = useNavigate();
  const renewRate = m.renew.ended ? (m.renew.renewed / m.renew.ended) * 100 : null;
  return (
    <>
      <Card title="会员等级与权益" hint="人数是今天有效的" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>等级</th>
                <th>怎么获得</th>
                <th>权益</th>
                <th className="r">人数</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(o.levels).map(([k, l]) => (
                <tr key={k}>
                  <td className="nowrap">
                    <span className="cell-title">{l.name}</span>
                  </td>
                  <td className="sub">
                    {l.rule}
                    {l.days ? `，${l.days} 天` : ''}
                  </td>
                  <td className="sub">
                    {l.discount < 1
                      ? `${l.categories.length ? l.categories.join('、') : '全部服务'} ${l.discount * 10} 折${k === 'gold' ? '，优先派 A 级服务商' : ''}`
                      : '基础服务'}
                  </td>
                  <td className="r num">{k === 'normal' ? '—' : (m.levels[k] ?? 0).toLocaleString('zh-CN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid g2 mt">
        <Card title="续费" hint={`到期前 ${o.remind_days} 天提醒；自动续费扣款失败宽限 ${o.grace_days} 天`}>
          <KV
            items={{
              近30天到期: `${m.renew.ended} 段（开了自动续费 ${m.renew.auto}）`,
              续上: `${m.renew.renewed} 段${renewRate == null ? '' : `，续费率 ${renewRate.toFixed(0)}%`}`,
              到期: `${m.renew.expired} 段`,
              宽限期内: `${m.renew.grace} 段，每天重试扣款`,
            }}
          />
          <h4 className="mt small">{o.remind_days} 天内到期</h4>
          {m.due.length === 0 ? (
            <p className="muted small">没有</p>
          ) : (
            <div className="stack small">
              {m.due.slice(0, 8).map((s) => (
                <div className="row" key={s.id}>
                  <span className="grow">
                    {s.resident} · {s.name}
                  </span>
                  <span className="sub">{s.end_on.slice(5)} 到期</span>
                  {s.auto_renew ? <Tag tone="ok">自动续费</Tag> : <Tag tone="warn">没开自动续费</Tag>}
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="银发关怀补贴" hint={`折扣由平台先垫付，月初向${o.elder_party}申领`}>
          <KV
            items={{
              本月已垫付: `${yuan(m.elder_month.amount)}（${m.elder_month.people} 位老人 ${m.elder_month.orders} 单）`,
              申领条件: `${o.elder_age} 岁以上、已实名，居家养老 / 健康医疗 8 折`,
            }}
          />
          <div className="table-wrap mt">
            <table className="table">
              <thead>
                <tr>
                  <th>账期</th>
                  <th>应收单</th>
                  <th className="r">金额</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {m.claims.map((c) => (
                  <tr key={c.id}>
                    <td>{c.period}</td>
                    <td className="mono small">{c.no}</td>
                    <td className="r num">{yuan(c.amount)}</td>
                    <td className="r">
                      <button className="btn sm ghost" onClick={() => navigate(`/finance/settle?id=${c.id}`)}>
                        看结算单
                      </button>
                    </td>
                  </tr>
                ))}
                {m.claims.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted small">
                      还没有申领过
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <Card title="会员动态" hint="最近 30 条：开通、续费、升级、到期、自动续费扣款" className="mt">
        <Timeline
          items={m.log.map((e) => ({
            title: `${e.resident} · ${e.action}`,
            meta: `${dt(e.at)} · ${e.actor}`,
            note: e.note || undefined,
            state: 'done' as const,
          }))}
        />
      </Card>
    </>
  );
}

const EMPTY = {
  name: '',
  kind: 'discount',
  rate: '0.8',
  max_off: '30',
  threshold: '100',
  cut: '20',
  category: '',
  audience: 'all',
  audience_category: '',
  community_id: '',
  budget: '2000',
  start_on: '',
  end_on: '',
  note: '',
};

function NewPromo({ o, done }: { o: MarketOptions; done: () => void }) {
  const navigate = useNavigate();
  const { act } = useAct(done);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(EMPTY);
  const [est, setEst] = useState<Estimate | null>(null);
  const [err, setErr] = useState('');
  const body = {
    ...v,
    rate: Number(v.rate),
    max_off: Number(v.max_off),
    threshold: Number(v.threshold),
    cut: Number(v.cut),
    budget: Number(v.budget),
    community_id: v.community_id ? Number(v.community_id) : null,
    audience_category: v.audience === 'category_90d' ? v.audience_category || o.categories[0] : '',
    name: v.name || '预估',
  };
  const key = JSON.stringify(body);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在表单内容变化时重新预估
  useEffect(() => {
    if (!open || !v.start_on || !v.end_on) return;
    const t = setTimeout(() => {
      api<Estimate>('/api/market/promos/estimate', { method: 'POST', json: body })
        .then((r) => {
          setEst(r);
          setErr('');
        })
        .catch((e) => setErr(String(e.message ?? e)));
    }, 300);
    return () => clearTimeout(t);
  }, [key, open]);
  const set = (k: keyof typeof EMPTY, x: string) => setV({ ...v, [k]: x });
  const start = () => {
    const d = new Date(`${o.today}T00:00:00`);
    const f = (n: number) => new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
    setV({ ...EMPTY, start_on: f(3), end_on: f(17) });
    setEst(null);
    setOpen(true);
  };
  return (
    <>
      <button className="btn primary" onClick={start}>
        <Plus size={16} /> 新建营销券
      </button>
      {open && (
        <Modal
          title="新建营销券"
          width={620}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!v.name.trim()}
                onClick={async () => {
                  const r = await act<{ id: number }>(
                    '/api/market/promos',
                    { ...body, name: v.name },
                    '已建策划，提交审批后才会发',
                  );
                  if (r) {
                    close();
                    navigate(`/product/members?id=${r.id}`, { replace: true });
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
              <input className="input" value={v.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label="类型" required>
              <select className="select" value={v.kind} onChange={(e) => set('kind', e.target.value)}>
                {Object.entries(o.promo_kinds).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="适用品类">
              <select
                className="select"
                value={v.category}
                disabled={v.kind === 'trial'}
                onChange={(e) => set('category', e.target.value)}
              >
                <option value="">全品类</option>
                {o.categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            {v.kind === 'discount' && (
              <>
                <Field label="折扣（0.8 = 8 折）" required>
                  <input
                    className="input"
                    type="number"
                    step="0.05"
                    value={v.rate}
                    onChange={(e) => set('rate', e.target.value)}
                  />
                </Field>
                <Field label="最多减（元）" required>
                  <input
                    className="input"
                    type="number"
                    value={v.max_off}
                    onChange={(e) => set('max_off', e.target.value)}
                  />
                </Field>
              </>
            )}
            {v.kind === 'cut' && (
              <>
                <Field label="满（元）" required>
                  <input
                    className="input"
                    type="number"
                    value={v.threshold}
                    onChange={(e) => set('threshold', e.target.value)}
                  />
                </Field>
                <Field label="减（元）" required>
                  <input className="input" type="number" value={v.cut} onChange={(e) => set('cut', e.target.value)} />
                </Field>
              </>
            )}
            {v.kind === 'trial' && (
              <Field label="权益" full>
                <span className="sub">
                  领取即开通金卡 {o.trial_days} 天（全部服务 9 折、优先派 A 级），看体验后买年卡的比例
                </span>
              </Field>
            )}
            <Field label="面向人群" required>
              <select className="select" value={v.audience} onChange={(e) => set('audience', e.target.value)}>
                {Object.entries(o.audiences).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            {v.audience === 'category_90d' ? (
              <Field label="按哪个品类圈人" required>
                <select
                  className="select"
                  value={v.audience_category || o.categories[0]}
                  onChange={(e) => set('audience_category', e.target.value)}
                >
                  {o.categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="小区">
                <select className="select" value={v.community_id} onChange={(e) => set('community_id', e.target.value)}>
                  <option value="">全部小区</option>
                  {o.communities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="开始" required>
              <input
                className="input"
                type="date"
                value={v.start_on}
                onChange={(e) => set('start_on', e.target.value)}
              />
            </Field>
            <Field label="结束" required>
              <input className="input" type="date" value={v.end_on} onChange={(e) => set('end_on', e.target.value)} />
            </Field>
            <Field label="预算（元）" required help="优惠花到预算就自动停券">
              <input className="input" type="number" value={v.budget} onChange={(e) => set('budget', e.target.value)} />
            </Field>
            <Field label="策划说明" full>
              <textarea className="textarea" rows={2} value={v.note} onChange={(e) => set('note', e.target.value)} />
            </Field>
          </div>
          <div className={`notice-bar mt${est?.over_budget ? ' danger' : ''}`}>
            {err ? (
              err
            ) : est ? (
              <>
                按今天的受众能圈到 <b>{est.audience}</b> 人；{est.basis}：领取 {pct(est.claim_rate)}、使用{' '}
                {pct(est.use_rate)}，预计核销 {est.uses} 张、花 {yuan(Math.round(est.cost))}
                {est.over_budget ? '，超过预算，会提前停券' : `（预算 ${yuan(Number(v.budget))}）`}，带来流水约{' '}
                {yuan(Math.round(est.gmv))}。
              </>
            ) : (
              '填好后自动预估'
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function PromoSheet({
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
  const d = useLoad(() => api<PromoDetail>(`/api/market/promos/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/market/promos/${id}/${a}`;
  const can = me.can_write;
  const admin = me.role === 'admin';
  const s = x?.stats;
  return (
    <Sheet
      title={x?.name ?? '营销活动'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.promo_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.status === 'plan' && (
              <button className="btn primary" onClick={() => act(path('submit'), {}, '已提交审批')}>
                提交审批
              </button>
            )}
            {can && admin && x.status === 'approve' && (
              <>
                <ReasonButton
                  label="驳回"
                  title="驳回营销活动"
                  text="写清楚哪里要改，策划人改后重新建一个。"
                  need="驳回意见"
                  danger
                  onOk={(r) => act(path('decide'), { ok: false, note: r }, '已驳回')}
                />
                <button className="btn primary" onClick={() => act(path('decide'), { ok: true }, '已通过，开始日推送')}>
                  审批通过
                </button>
              </>
            )}
            {can && x.status === 'redeem' && (
              <ReasonButton
                label="提前结束"
                title="提前结束"
                text="没用的券作废（已开通的体验卡照常用完），进待复盘。"
                need="原因"
                danger
                onOk={(r) => act(path('stop'), { note: r }, '已结束')}
              />
            )}
            {can && x.status === 'review' && (
              <ReasonButton
                label="写复盘"
                title="复盘"
                text="数据系统已经算好了，写结论：效果怎样、问题在哪、下次怎么改。"
                need="复盘结论"
                primary
                onOk={(r) => act(path('review'), { note: r }, '已复盘')}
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
              stages={stagesOf(o.promo_status, o.promo_stages)}
              current={x.status === 'rejected' ? 'approve' : x.status}
              failed={x.status === 'rejected'}
            />
            {x.status === 'rejected' && <div className="notice-bar danger mt">已驳回：{x.opinion}</div>}
            {x.status === 'approve' && !admin && <div className="notice-bar mt">等管理员审批</div>}
            {x.stop_reason && <div className="notice-bar mt">提前结束：{x.stop_reason}</div>}
          </Section>
          <Section title="活动设置">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                类型: o.promo_kinds[x.kind],
                规则: x.rule,
                面向: `${x.audience_name} · ${x.community}`,
                时间: `${x.start_on} ~ ${x.end_on}${x.kind === 'trial' ? '' : `（领券后 ${o.coupon_days} 天内有效）`}`,
                预算: yuan(x.budget),
                策划: `${x.proposer} · ${dt(x.created_at)}`,
                审批: x.decided_by ? `${x.decided_by}${x.opinion ? `：${x.opinion}` : ''}` : '—',
                说明: x.note || '—',
              }}
            />
          </Section>
          <Section title={s ? '效果' : '预估'} extra={<span className="muted small">{x.estimate.basis}</span>}>
            {s ? (
              <KV
                items={{
                  推送: `${s.pushed} 人`,
                  领取: `${s.claimed} 人（${pct(s.claim_rate)}，预估 ${pct(x.estimate.claim_rate)}）`,
                  ...(x.kind === 'trial'
                    ? {
                        体验后买金卡: `${s.converted} / ${s.trials} 人（${pct(s.use_rate)}）`,
                        体验期下单: `${s.orders} 单`,
                      }
                    : { 使用: `${s.used} 张（核销率 ${pct(s.use_rate)}，预估 ${pct(x.estimate.use_rate)}）` }),
                  花掉: `${yuan(s.cost)}（预算剩 ${yuan(s.budget_left)}）`,
                  带来流水: `${yuan(s.gmv)}，ROI ${s.roi ?? '—'}`,
                  新客首单: `${s.first_orders} 单`,
                  券状态: Object.entries(x.coupons)
                    .map(([k, n]) => `${o.coupon_status[k]} ${n}`)
                    .join('、'),
                }}
              />
            ) : (
              <KV
                items={{
                  圈到: `${x.estimate.audience} 人（按${x.status === 'plan' ? '策划' : '提交'}时的受众）`,
                  领取率: pct(x.estimate.claim_rate),
                  使用率: pct(x.estimate.use_rate),
                  预计核销: `${x.estimate.uses} 张，每张约 ${yuan(x.estimate.per_use)}`,
                  预计花费: (
                    <span className={x.estimate.over_budget ? 'danger-text' : ''}>
                      {yuan(Math.round(x.estimate.cost))}
                      {x.estimate.over_budget ? '，超预算会提前停券' : ''}
                    </span>
                  ),
                  预计流水: yuan(Math.round(x.estimate.gmv)),
                }}
              />
            )}
            {x.review_note && <div className="notice-bar mt">复盘：{x.review_note}</div>}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
