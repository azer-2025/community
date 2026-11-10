import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { KV, ListPage, Status, Tag } from '../kit';
import { stagesOf } from '../live';
import {
  type ChangeRow,
  ChangeSheet,
  changeStage,
  changeStatus,
  type ItemRow,
  ItemSheet,
  type PricingOptions,
} from '../pricingKit';

/** Token 定价：各模型的成本价、售价、毛利；物业超出额度的部分和开发者按量都按当天的价计费；调价测算按上个账期的真实用量。 */
export default function TokenPricing() {
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<PricingOptions>('/api/pricing/options'));
  const list = useLoad(() => api<{ rows: ItemRow[]; changes: ChangeRow[] }>('/api/pricing/items?kind=model'));
  const item = Number(sp.get('item')) || null;
  const change = Number(sp.get('change')) || null;
  const go = (p: Record<string, string>) => setSp(p, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const { rows, changes } = list.data;
  const S = changeStatus(o);
  const open = changes.filter((c) => ['propose', 'measured', 'approve', 'notice'].includes(c.status));
  const chat = rows.filter((r) => r.model?.kind === 'chat');
  const avg = chat.reduce((s, r) => s + (r.margin ?? 0), 0) / (chat.length || 1);
  const month = o.today.slice(0, 7);
  return (
    <>
      <ListPage
        live
        title="Token 定价"
        sub="对外售价按模型定，客户类型再乘差价系数；物业超出套餐额度的部分、开发者的全部用量按当天的价计费。调价按上个账期的真实用量测算，审批后公示，到日子自动生效"
        stages={stagesOf(o.change_status, o.change_stages)}
        stageOf={changeStage}
        flowTitle="调价流程"
        stats={[
          {
            label: '在售模型',
            value: rows.length,
            unit: '个',
            foot: `${chat.length} 个对话模型 + ${rows.length - chat.length} 个向量模型`,
          },
          { label: '对话模型平均毛利率', value: `${(avg * 100).toFixed(0)}%`, foot: '按输入:输出 = 3:1 加权' },
          {
            label: '调价在走流程',
            value: open.length,
            unit: '单',
            foot: `待审批 ${open.filter((c) => c.status === 'approve').length} · 公示中 ${open.filter((c) => c.status === 'notice').length}`,
          },
          {
            label: '本月已生效',
            value: changes.filter((c) => c.status === 'live' && (c.effective_at ?? '').startsWith(month)).length,
            unit: '单',
          },
        ]}
        before={
          <div className="grid g-2-1">
            <Card title="当前价目表" hint="元 / 百万 token · 点模型看价格历史、发起调价" flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>模型</th>
                      <th className="r">输入成本</th>
                      <th className="r">输入售价</th>
                      <th className="r">输出成本</th>
                      <th className="r">输出售价</th>
                      <th className="r">毛利率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="clickable" onClick={() => go({ item: String(r.id) })}>
                        <td>
                          <span className="cell-title">{r.name}</span>
                          <span className="cell-sub">{r.model?.src}</span>
                        </td>
                        <td className="r muted">{r.model?.in_cost}</td>
                        <td className="r">
                          <b>{r.values.in}</b>
                        </td>
                        <td className="r muted">{r.model?.kind === 'chat' ? r.model.out_cost : '—'}</td>
                        <td className="r">{r.model?.kind === 'chat' ? <b>{r.values.out}</b> : '—'}</td>
                        <td className="r">
                          {r.margin == null ? (
                            '—'
                          ) : (
                            <Tag tone={r.margin < o.margin_warn ? 'warn' : 'ok'}>{(r.margin * 100).toFixed(0)}%</Tag>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="怎么计费">
              <KV
                items={{
                  物业: `套餐额度内不另收；超出部分按标准价 × ${o.tier.property}（体验版超出后降到本地小模型、不收费）`,
                  开发者: `第三方智能体调用全部按量，标准价 × ${o.tier.developer}`,
                  用量: `按对话记录估：每轮输入 = 系统提示 ${o.token.sys} + 知识库片段 ${o.token.kb} + 前几轮对话和问题（每字 ${o.token.per_char} token），输出 = 回答字数 × ${o.token.per_char}`,
                  调价: `不能低于成本价；涨价公示 ${o.notice_up.model} 天、降价 ${o.notice_down} 天；毛利率低于 ${o.margin_warn * 100}% 测算时预警`,
                }}
              />
              <button className="link small mt" onClick={() => navigate('/compute/quota')}>
                看各客户的用量和账单
              </button>
            </Card>
          </div>
        }
        rows={changes}
        onRow={(c) => go({ change: String(c.id) })}
        tabs={[
          { value: 'all', label: '全部调价单' },
          { value: 'open', label: '在走流程', filter: (c) => open.includes(c) },
          { value: 'up', label: '涨价', filter: (c) => c.new > c.old },
          { value: 'down', label: '降价', filter: (c) => c.new < c.old },
        ]}
        search={(c) => `${c.no} ${c.item} ${c.reason}`}
        searchHint="搜单号、模型、原因"
        columns={[
          {
            title: '调价单',
            render: (c) => (
              <>
                <span className="cell-title">
                  {c.item} · {c.field === 'in' ? '输入' : '输出'}
                </span>
                <span className="cell-sub mono">{c.no}</span>
              </>
            ),
          },
          {
            title: '价格变化',
            nowrap: true,
            render: (c) => (
              <>
                <span className="muted">{c.old}</span> → <b className={c.worse ? 'danger-text' : ''}>{c.new}</b>
              </>
            ),
          },
          { title: '原因', render: (c) => <span className="sub">{c.reason}</span> },
          {
            title: '测算（上个账期真实用量）',
            render: (c) =>
              'summary' in c.impact ? (
                <span className="sub">
                  {String(c.impact.customers)} 个客户，月收入 {(c.impact.monthly as number) >= 0 ? '+' : '-'}¥
                  {Math.abs(c.impact.monthly as number)}
                </span>
              ) : (
                <span className="muted">待测算</span>
              ),
          },
          {
            title: '生效',
            render: (c) => <span className="sub">{c.effective_at ? dt(c.effective_at) : `计划 ${c.planned_on}`}</span>,
            nowrap: true,
          },
          { title: '状态', render: (c) => <Status map={S} value={c.status} /> },
        ]}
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
