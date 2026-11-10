import { useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Seg, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { KV, ListPage, Status } from '../kit';
import { stagesOf } from '../live';
import {
  type ChangeRow,
  ChangeSheet,
  changeStatus,
  fmtVal,
  type ItemRow,
  ItemSheet,
  type PricingOptions,
} from '../pricingKit';

type Kind = 'service' | 'plan';

/** 产品与套餐定价：居民服务单价、物业套餐（月费 + 月额度）；调价按真实订单 / 用量测算后审批、公示，到日子自动生效。 */
export default function Pricing() {
  const [sp, setSp] = useSearchParams();
  const kind = (sp.get('kind') as Kind) || 'service';
  const opts = useLoad(() => api<PricingOptions>('/api/pricing/options'));
  const list = useLoad(() => api<{ rows: ItemRow[]; changes: ChangeRow[] }>(`/api/pricing/items?kind=${kind}`), [kind]);
  const item = Number(sp.get('item')) || null;
  const change = Number(sp.get('change')) || null;
  const go = (p: Record<string, string>) => setSp({ kind, ...p }, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const { rows, changes } = list.data;
  const S = changeStatus(o);
  const open = changes.filter((c) => ['propose', 'measured', 'approve', 'notice'].includes(c.status));
  const stages = stagesOf(o.change_status, o.change_stages);
  return (
    <>
      <ListPage
        key={kind}
        live
        title="产品与套餐定价"
        sub="居民服务单价、物业套餐的月费和月额度；调价先按真实订单 / 用量测算影响，管理员审批后公示，到生效日自动生效（已下的单、已发的额度不受影响）"
        actions={
          <Seg<Kind>
            value={kind}
            onChange={(k) => setSp({ kind: k }, { replace: true })}
            items={[
              { value: 'service', label: '居民服务' },
              { value: 'plan', label: '物业套餐' },
            ]}
          />
        }
        stages={stages}
        stageOf={(r) => r.open?.status ?? 'live'}
        flowTitle="调价流程（按价目当前所在环节）"
        stats={[
          { label: kind === 'service' ? '在售服务' : '套餐', value: rows.length, unit: '个' },
          {
            label: '调价在走流程',
            value: open.length,
            unit: '单',
            foot: `待测算 ${open.filter((c) => c.status === 'propose').length} · 待审批 ${open.filter((c) => c.status === 'approve').length}`,
          },
          {
            label: '公示中',
            value: open.filter((c) => c.status === 'notice').length,
            unit: '单',
            foot: '到生效日自动生效',
          },
          kind === 'service'
            ? {
                label: '近 30 天完成',
                value: rows.reduce((s, r) => s + (r.orders_30d ?? 0), 0),
                unit: '单',
                foot: '测算调价影响就用这些订单',
              }
            : {
                label: '在用客户',
                value: rows.reduce((s, r) => s + (r.customers ?? 0), 0),
                unit: '个',
                foot: '每个小区的物业是一个客户',
              },
        ]}
        before={
          <Card title="调价规则" hint="后端按这些规则拦">
            <KV
              items={{
                一次一张: '一个价目同时只能有一张在走流程的调价单',
                测算: `居民服务按最近 30 天完成的订单算居民、服务商、物业、平台各变多少；套餐按上个账期真实用量算`,
                审批: '只有管理员能审批；驳回要写原因',
                公示: `涨价 / 减额度：居民服务 ${o.notice_up.service} 天、套餐 ${o.notice_up.plan} 天；降价 / 加额度 ${o.notice_down} 天。公示期从审批那天算，审批晚了生效日往后推`,
                生效: '居民服务按下单那一刻的单价；套餐只能从某月 1 日起变，正在用的客户当月不变',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'open', label: '调价中', filter: (r: ItemRow) => !!r.open },
        ]}
        search={(r) => `${r.name} ${r.category ?? ''}`}
        searchHint={kind === 'service' ? '搜服务、品类' : '搜套餐'}
        rows={rows}
        onRow={(r) => go({ item: String(r.id) })}
        columns={
          kind === 'service'
            ? [
                {
                  title: '服务',
                  render: (r) => (
                    <>
                      <span className="cell-title">{r.name}</span>
                      <span className="cell-sub">{r.category}</span>
                    </>
                  ),
                },
                {
                  title: '单价',
                  render: (r) => (
                    <>
                      <b>{fmtVal('price', r.values.price)}</b>
                      {r.open && <span className="cell-sub">拟调为 {fmtVal('price', r.open.new)}</span>}
                    </>
                  ),
                  align: 'r',
                  nowrap: true,
                },
                { title: '近 30 天完成', render: (r) => `${r.orders_30d} 单`, align: 'r', nowrap: true },
                { title: '调过几次', render: (r) => r.versions - 1, align: 'r' },
                {
                  title: '调价',
                  render: (r) => (r.open ? <Status map={S} value={r.open.status} /> : <span className="muted">—</span>),
                },
              ]
            : [
                {
                  title: '套餐',
                  render: (r) => (
                    <>
                      <span className="cell-title">{r.name}</span>
                      <span className="cell-sub">
                        并发 {r.plan?.conc} 路 · {r.plan && o.plan_policy[r.plan.policy]}
                      </span>
                    </>
                  ),
                },
                { title: '月费', render: (r) => <b>{fmtVal('fee', r.values.fee)}</b>, align: 'r', nowrap: true },
                {
                  title: '月额度',
                  render: (r) => `${r.values.quota.toLocaleString('zh-CN')} 万 token`,
                  align: 'r',
                  nowrap: true,
                },
                { title: '在用客户', render: (r) => r.customers, align: 'r' },
                {
                  title: '调价',
                  render: (r) =>
                    r.open ? (
                      <>
                        <Status map={S} value={r.open.status} />
                        <span className="cell-sub">
                          {o.fields.plan[r.open.field].replace(/（.*）/, '')} → {fmtVal(r.open.field, r.open.new)}
                        </span>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    ),
                },
              ]
        }
        after={
          <Card title="调价单" hint={`${changes.length} 张`} flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>调价单</th>
                    <th>调整</th>
                    <th>原因</th>
                    <th>测算</th>
                    <th>生效</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => go({ change: String(c.id) })}>
                      <td>
                        <span className="cell-title">{c.item}</span>
                        <span className="cell-sub mono">{c.no}</span>
                      </td>
                      <td className="nowrap">
                        {fmtVal(c.field, c.old)} →{' '}
                        <b className={c.worse ? 'danger-text' : ''}>{fmtVal(c.field, c.new)}</b>
                      </td>
                      <td className="sub">{c.reason}</td>
                      <td className="sub">{'summary' in c.impact ? c.impact.summary : '待测算'}</td>
                      <td className="nowrap sub">{c.effective_at ? dt(c.effective_at) : `计划 ${c.planned_on}`}</td>
                      <td>
                        <Status map={S} value={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        }
      />
      {item && !change && (
        <ItemSheet
          id={item}
          o={o}
          onClose={() => go({})}
          openChange={(id) => go({ change: String(id) })}
          changed={list.reload}
        />
      )}
      {change && <ChangeSheet id={change} o={o} onClose={() => go({})} changed={list.reload} />}
    </>
  );
}
