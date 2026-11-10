/**
 * 产品与套餐定价、Token 定价共用：调价单详情、发起调价。规则和状态名都从 /api/pricing/options 拿。
 */
import { useState } from 'react';
import { api } from '../../api/client';
import { Field, LoadError, Loading, Modal, press, Sheet, useLoad } from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';
import { FlowStrip, KV, Section, Status, type StatusMap, Timeline } from './kit';
import { type Ev, ReasonButton, stagesOf, statusMap, timeline, useAct } from './live';

export interface PricingOptions {
  kinds: Record<string, string>;
  fields: Record<string, Record<string, string>>;
  change_status: Record<string, string>;
  change_stages: string[];
  notice_up: Record<string, number>;
  notice_down: number;
  margin_warn: number;
  models: Record<string, { name: string; src: string; kind: string; in_cost: number; out_cost: number }>;
  plans: Record<string, { name: string; conc: number; policy: string }>;
  plan_order: string[];
  plan_policy: Record<string, string>;
  tier: Record<string, number>;
  account_kinds: Record<string, string>;
  quota_warn: number;
  quota_status: Record<string, string>;
  quota_stages: Record<string, string>;
  pack_sizes: number[];
  pack_price: number;
  line_kinds: Record<string, string>;
  approver_roles: string[];
  agent_model: Record<string, string>;
  default_model: string;
  token: { per_char: number; sys: number; kb: number };
  today: string;
  period: string;
  earliest: Record<string, { up: string; down: string }>;
}

export interface Impact {
  summary: string;
  [k: string]: unknown;
}

export interface ChangeRow {
  id: number;
  no: string;
  item_id: number;
  item: string;
  kind: string;
  code: string;
  field: string;
  old: number;
  new: number;
  worse: boolean;
  reason: string;
  status: string;
  planned_on: string;
  effective_at: string | null;
  impact: Impact | Record<string, never>;
  proposer: string;
  decided_by: string;
  opinion: string;
  created_at: string;
}

export interface ItemRow {
  id: number;
  kind: string;
  code: string;
  name: string;
  unit: string;
  values: Record<string, number>;
  margin: number | null;
  open: ChangeRow | null;
  versions: number;
  category?: string;
  orders_30d?: number;
  customers?: number;
  plan?: { name: string; conc: number; policy: string };
  model?: { name: string; src: string; kind: string; in_cost: number; out_cost: number };
}

export const CHANGE_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'solid' | 'soft' | 'dim'> = {
  propose: 'soft',
  measured: 'solid',
  approve: 'warn',
  notice: 'warn',
  live: 'ok',
  rejected: 'danger',
  withdrawn: 'dim',
};

export const changeStatus = (o: PricingOptions): StatusMap => statusMap(o.change_status, CHANGE_TONE);

/** 驳回 / 撤回停在审批那一步显示 */
export const changeStage = (c: ChangeRow) =>
  c.status === 'rejected' ? 'approve' : c.status === 'withdrawn' ? 'propose' : c.status;

export const signed = (v: number) =>
  `${v >= 0 ? '+' : '-'}¥${Math.abs(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

export const fmtVal = (field: string, v: number) => (field === 'quota' ? `${v.toLocaleString('zh-CN')} 万` : `¥${v}`);

/** 调价单详情：流程、调价内容、测算结果（真实数据）、处理记录、按环节的操作 */
export function ChangeSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: PricingOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const d = useLoad(() => api<ChangeRow & { events: Ev[] }>(`/api/pricing/changes/${id}`), [id]);
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const S = changeStatus(o);
  const c = d.data;
  const admin = o.approver_roles.includes(me.role);
  const label = c ? o.fields[c.kind][c.field] : '';
  const up = c?.worse;
  const days = c ? (up ? o.notice_up[c.kind] : o.notice_down) : 0;
  return (
    <Sheet
      title={c ? `${c.item} · ${label}` : '调价单'}
      width={620}
      onClose={onClose}
      extra={c && <Status map={S} value={c.status} />}
      footer={(close) =>
        c && (
          <>
            {me.can_write && ['propose', 'measured', 'approve', 'notice'].includes(c.status) && (
              <ReasonButton
                label="撤回"
                title={`撤回调价单 ${c.no}`}
                text="撤回后这张单作废，价格维持不变；要调价重新发起。"
                need="撤回原因"
                onOk={(note) => act(`/api/pricing/changes/${c.id}/withdraw`, { note }, '已撤回')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && c.status === 'propose' && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act(`/api/pricing/changes/${c.id}/measure`, {}, '已按真实数据测算')}
              >
                测算影响
              </button>
            )}
            {me.can_write && c.status === 'measured' && (
              <>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => act(`/api/pricing/changes/${c.id}/measure`, {}, '已重新测算')}
                >
                  重新测算
                </button>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => act(`/api/pricing/changes/${c.id}/submit`, {}, '已提交审批')}
                >
                  提交审批
                </button>
              </>
            )}
            {c.status === 'approve' && admin && (
              <>
                <ReasonButton
                  label="驳回"
                  title={`驳回调价单 ${c.no}`}
                  text="驳回后价格不变，提出人可以改了重新发起。"
                  need="驳回原因"
                  danger
                  onOk={(note) => act(`/api/pricing/changes/${c.id}/decide`, { ok: false, note }, '已驳回')}
                />
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => act(`/api/pricing/changes/${c.id}/decide`, { ok: true }, '审批通过，开始公示')}
                >
                  审批通过
                </button>
              </>
            )}
            {c.status === 'approve' && !admin && <span className="muted small">等管理员审批</span>}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!c && !d.error && <Loading />}
      {c && (
        <>
          <Section title="走到哪一步">
            <FlowStrip
              stages={stagesOf(o.change_status, o.change_stages)}
              current={changeStage(c)}
              failed={c.status === 'rejected' || c.status === 'withdrawn'}
            />
            {c.status === 'rejected' && <div className="notice-bar danger mt">驳回：{c.opinion}</div>}
            {c.status === 'notice' && c.effective_at && (
              <div className="notice-bar mt">
                公示中，{dt(c.effective_at)} 自动生效；生效前下的单 / 已发的额度按原价。
              </div>
            )}
          </Section>
          <Section title="调价内容">
            <KV
              items={{
                调价单号: <span className="mono">{c.no}</span>,
                价目: `${o.kinds[c.kind]} · ${c.item}`,
                调整项: label,
                调整: (
                  <>
                    {fmtVal(c.field, c.old)} → <b className={up ? 'danger-text' : ''}>{fmtVal(c.field, c.new)}</b>（
                    {c.new > c.old ? '+' : ''}
                    {(((c.new - c.old) / c.old) * 100).toFixed(1)}%）
                  </>
                ),
                计划生效: c.planned_on,
                公示期: `${up ? '对客户不利' : '对客户有利'}，公示 ${days} 天${c.kind === 'plan' ? '，从某月 1 日起变' : ''}`,
                提出人: `${c.proposer} · ${dt(c.created_at)}`,
                原因: c.reason,
                ...(c.decided_by ? { 审批: `${c.decided_by}${c.opinion ? `：${c.opinion}` : ''}` } : {}),
              }}
            />
          </Section>
          <Section title="影响测算">
            {'summary' in c.impact ? (
              <>
                <div className="notice-bar">{c.impact.summary}</div>
                <ImpactDetail c={c} />
              </>
            ) : (
              <p className="muted small">还没测算。点「测算影响」按最近 30 天的真实订单 / 上个账期的真实用量算。</p>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(c.events, (x) => dt(x))} />
          </Section>
        </>
      )}
    </Sheet>
  );
}

function ImpactDetail({ c }: { c: ChangeRow }) {
  const m = c.impact as Record<string, unknown>;
  const n = (k: string) => Number(m[k] ?? 0);
  if (c.kind === 'service')
    return (
      <KV
        items={{
          '近 30 天完成': `${n('orders')} 单 · ${n('residents')} 位居民`,
          居民每月多付: signed(n('resident_delta')),
          服务商: signed(n('provider_delta')),
          小区物业: signed(n('property_delta')),
          平台: signed(n('platform_delta')),
          在途订单: `${n('active')} 单，按下单时的价格`,
        }}
      />
    );
  if (c.kind === 'plan') {
    const usage = (m.usage as { name: string; used: number; out_old: string | null; out_new: string | null }[]) ?? [];
    return (
      <>
        <KV
          items={{
            受影响客户: `${n('customers')} 个：${((m.names as string[]) ?? []).join('、') || '—'}`,
            ...(c.field === 'fee'
              ? { 月收入变化: signed(n('monthly')) }
              : {
                  用完额度的客户: `${n('exceed_before')} → ${n('exceed_after')} 个（按 ${m.period} 真实用量）`,
                  超额收入变化: `${signed(n('monthly'))} / 月`,
                }),
          }}
        />
        {usage.length > 0 && (
          <table className="table mt">
            <thead>
              <tr>
                <th>客户</th>
                <th className="r">{String(m.period)} 用量（万 token）</th>
                <th>原额度用完</th>
                <th>新额度用完</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((u) => (
                <tr key={u.name}>
                  <td>{u.name}</td>
                  <td className="r">{u.used.toLocaleString('zh-CN')}</td>
                  <td>{u.out_old ?? '没用完'}</td>
                  <td className={u.out_new !== u.out_old ? 'warn-text' : ''}>{u.out_new ?? '没用完'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </>
    );
  }
  const mo = m.margin_old as number | null;
  const mn = m.margin_new as number | null;
  return (
    <KV
      items={{
        [`${m.period} 总用量`]: `${(n('tokens') / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 0 })} 万 token`,
        其中计费的: `${(n('billable') / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 万 token（物业超出额度的部分 + 开发者按量）`,
        受影响客户: `${n('customers')} 个`,
        月收入变化: signed(n('monthly')),
        成本价: `¥${n('cost')} / 百万 token`,
        毛利率: mo == null || mn == null ? '—' : `${(mo * 100).toFixed(0)}% → ${(mn * 100).toFixed(0)}%`,
      }}
    />
  );
}

/** 发起调价：选字段、新值、计划生效日（按公示期给最早日期） */
export function ProposeModal({
  item,
  o,
  onClose,
  onDone,
}: {
  item: ItemRow;
  o: PricingOptions;
  onClose: () => void;
  onDone: (id: number) => void;
}) {
  const fields = Object.entries(o.fields[item.kind]).filter(
    ([f]) => !(item.kind === 'model' && f === 'out' && item.model?.kind === 'embed'),
  );
  const [field, setField] = useState(fields[0][0]);
  const [v, setV] = useState('');
  const [reason, setReason] = useState('');
  const old = item.values[field];
  const n = Number(v);
  const worse = field === 'quota' ? n < old : n > old;
  const first = o.earliest[item.kind][worse ? 'up' : 'down'];
  const [planned, setPlanned] = useState('');
  const date = planned && planned >= first ? planned : first;
  const { act, busy } = useAct(() => undefined);
  const cost = item.model ? (field === 'in' ? item.model.in_cost : item.model.out_cost) : null;
  const ok = v.trim() !== '' && n > 0 && n !== old && reason.trim() !== '';
  return (
    <Modal
      title={`发起调价 · ${item.name}`}
      width={520}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!ok || busy}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/pricing/changes',
                { item_id: item.id, field, new: n, reason, planned_on: date },
                '调价单已提出，下一步测算影响',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            提出
          </button>
        </>
      )}
    >
      <div className="form-grid">
        {fields.length > 1 && (
          <Field label="调整项" required htmlFor="pc-field">
            <select
              id="pc-field"
              className="select"
              value={field}
              onChange={(e) => {
                setField(e.target.value);
                setV('');
              }}
            >
              {fields.map(([f, name]) => (
                <option key={f} value={f}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field
          label={`新值（${o.fields[item.kind][field]}）`}
          required
          htmlFor="pc-new"
          help={`现在 ${fmtVal(field, old)}${cost != null ? `，成本价 ${cost}（不能低于成本）` : ''}`}
        >
          <input
            id="pc-new"
            className="input"
            inputMode="decimal"
            value={v}
            onChange={(e) => setV(e.target.value)}
            autoFocus
          />
        </Field>
        <Field
          label="计划生效日"
          required
          htmlFor="pc-date"
          help={`${worse ? '涨价 / 减额度' : '降价 / 加额度'}公示 ${worse ? o.notice_up[item.kind] : o.notice_down} 天，最早 ${first}${item.kind === 'plan' ? '（套餐只能从 1 日起变）' : ''}；审批晚了会按审批日往后推`}
        >
          <input
            id="pc-date"
            className="input"
            type="date"
            min={first}
            value={date}
            onChange={(e) => setPlanned(e.target.value)}
          />
        </Field>
        <Field label="调价原因" required full htmlFor="pc-reason">
          <textarea
            id="pc-reason"
            className="textarea"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}

export interface ItemDetail extends ItemRow {
  history: { values: Record<string, number>; effective_at: string; note: string; change_id: number | null }[];
  changes: ChangeRow[];
}

/** 价目详情：现价、价格历史、调价单 */
export function ItemSheet({
  id,
  o,
  onClose,
  openChange,
  changed,
}: {
  id: number;
  o: PricingOptions;
  onClose: () => void;
  openChange: (id: number) => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const d = useLoad(() => api<ItemDetail>(`/api/pricing/items/${id}`), [id]);
  const [asking, setAsking] = useState(false);
  const it = d.data;
  const S = changeStatus(o);
  const fields = it ? Object.entries(o.fields[it.kind]) : [];
  return (
    <>
      <Sheet
        title={it?.name ?? '价目'}
        width={600}
        onClose={onClose}
        extra={it?.open && <Status map={S} value={it.open.status} />}
        footer={(close) =>
          it && (
            <>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {it.open ? (
                <button className="btn primary" onClick={() => it.open && openChange(it.open.id)}>
                  看在走的调价单
                </button>
              ) : (
                me.can_write && (
                  <button className="btn primary" onClick={() => setAsking(true)}>
                    发起调价
                  </button>
                )
              )}
            </>
          )
        }
      >
        {d.error && <LoadError error={d.error} onRetry={d.reload} />}
        {!it && !d.error && <Loading />}
        {it && (
          <>
            <Section title="现价">
              <KV
                items={{
                  价目: `${o.kinds[it.kind]} · ${it.name}`,
                  ...Object.fromEntries(fields.map(([f, name]) => [name, <b key={f}>{fmtVal(f, it.values[f])}</b>])),
                  ...(it.kind === 'service'
                    ? {
                        品类: it.category,
                        '近 30 天完成': `${it.orders_30d} 单`,
                        分成: '服务商按签约比例、物业 5%，其余归平台',
                      }
                    : {}),
                  ...(it.kind === 'plan' && it.plan
                    ? {
                        并发上限: `${it.plan.conc} 路`,
                        用完后: o.plan_policy[it.plan.policy],
                        在用客户: `${it.customers} 个`,
                      }
                    : {}),
                  ...(it.kind === 'model' && it.model
                    ? {
                        来源: it.model.src,
                        成本价: `输入 ${it.model.in_cost}${it.model.kind === 'chat' ? ` / 输出 ${it.model.out_cost}` : ''} 元 / 百万 token`,
                        毛利率: it.margin == null ? '—' : `${(it.margin * 100).toFixed(0)}%（输入:输出 = 3:1 加权）`,
                      }
                    : {}),
                }}
              />
            </Section>
            <Section title={`价格历史（${it.history.length}）`}>
              <table className="table">
                <thead>
                  <tr>
                    <th>生效</th>
                    {fields.map(([f, name]) => (
                      <th key={f} className="r">
                        {name.replace(/（.*）/, '')}
                      </th>
                    ))}
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {[...it.history].reverse().map((h) => (
                    <tr key={h.effective_at}>
                      <td className="nowrap">{dt(h.effective_at, true)}</td>
                      {fields.map(([f]) => (
                        <td key={f} className="r">
                          {h.values[f]}
                        </td>
                      ))}
                      <td className="sub">{h.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <Section title={`调价单（${it.changes.length}）`}>
              {it.changes.length ? (
                <ul className="list">
                  {it.changes.map((c) => (
                    <li key={c.id} className="clickable" {...press(() => openChange(c.id))}>
                      <div className="li-main">
                        <div className="li-title">
                          {o.fields[c.kind][c.field].replace(/（.*）/, '')} {fmtVal(c.field, c.old)} →{' '}
                          {fmtVal(c.field, c.new)}
                        </div>
                        <div className="li-sub">
                          <span className="mono">{c.no}</span> · {c.reason}
                        </div>
                      </div>
                      <Status map={S} value={c.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">还没调过价</p>
              )}
            </Section>
          </>
        )}
      </Sheet>
      {asking && it && (
        <ProposeModal
          item={it}
          o={o}
          onClose={() => setAsking(false)}
          onDone={(cid) => {
            d.reload();
            changed();
            openChange(cid);
          }}
        />
      )}
    </>
  );
}
