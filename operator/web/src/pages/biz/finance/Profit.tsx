import { Calculator } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { HBars } from '../../../components/charts';
import { Card, LoadError, Loading, Seg, Sheet, useLoad, useToast } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, type FinanceOptions, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

interface Bill {
  id: number;
  no: string;
  period: string;
  kind: string;
  party: string;
  source: string;
  rule: string;
  orders: number;
  gross: number;
  rate: number;
  amount: number;
  deduct: number;
  status: string;
  dispute: string;
}
interface Detail extends Bill {
  lines: { kind: string; amount: number; ref: string; note: string }[];
  events: Ev[];
  settlement: { id: number; no: string; status: string } | null;
}

const TONES = { calc: 'soft', confirm: 'solid', dispute: 'danger', settling: 'warn', paid: 'ok' } as const;
// 有异议的停在「对方确认」这一步
const stageOf = (b: Bill) => (b.status === 'dispute' ? 'confirm' : b.status);

/** 分润管理：上月完成的服务单按规则算给服务商、小区物业（开发者、资产方、渠道从来源模块导入），对方确认后转结算付款。 */
export default function Profit() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const [period, setPeriod] = useState('');
  const opts = useLoad(() => api<FinanceOptions>('/api/finance/options'));
  const data = useLoad(
    () => api<{ period: string; rows: Bill[]; periods: string[] }>(`/api/finance/bills?period=${period}`),
    [period],
  );
  const { act } = useAct(data.reload);
  const toast = useToast();
  const open = Number(sp.get('id')) || null;
  if (opts.error || data.error) return <LoadError error={opts.error || data.error} onRetry={data.reload} />;
  if (!opts.data || !data.data) return <Loading />;
  const o = opts.data;
  const { rows, periods, period: cur } = data.data;
  const total = rows.reduce((s, b) => s + b.amount, 0);
  const kinds = Object.keys(o.bill_kinds);
  return (
    <>
      <ListPage
        live
        title="分润管理"
        sub="每月 1 日后按上月已完成的服务单算：服务商按签约比例、小区物业按小区流水，扣掉已确认的 SLA 扣罚和投诉赔付；发给对方确认，确认后自动生成结算单去付款"
        actions={
          <>
            {periods.length > 1 && (
              <Seg value={cur} onChange={setPeriod} items={periods.map((p) => ({ value: p, label: p }))} />
            )}
            {me.can_write && (
              <button
                className="btn primary"
                onClick={() =>
                  act<{ made: number; redone: number; locked: number }>(
                    '/api/finance/bills/generate',
                    { period: cur },
                    '',
                  ).then(
                    (r) => r && toast(`新出 ${r.made} 张，重算 ${r.redone} 张；已发给对方的 ${r.locked} 张锁定不动`),
                  )
                }
              >
                <Calculator size={15} /> 重新计算 {cur}
              </button>
            )}
          </>
        }
        stages={stagesOf(o.bill_status, o.bill_stages)}
        stageOf={stageOf}
        flowTitle={`分润流程（${cur} 账期）`}
        stats={[
          { label: '本期应分润', value: yuan(total, true), foot: `${rows.length} 张分润单` },
          {
            label: '已到账',
            value: yuan(
              rows.filter((b) => b.status === 'paid').reduce((s, b) => s + b.amount, 0),
              true,
            ),
            foot: `${rows.filter((b) => b.status === 'paid').length} 张`,
          },
          {
            label: '扣罚与赔付',
            value: yuan(rows.reduce((s, b) => s + b.deduct, 0)),
            foot: 'SLA 扣罚 + 投诉赔付',
          },
          {
            label: '有异议 / 待发出',
            value: `${rows.filter((b) => b.status === 'dispute').length} / ${rows.filter((b) => b.status === 'calc').length}`,
            unit: '张',
            foot: '异议要核实后重算再发',
          },
        ]}
        before={
          <div className="grid g2">
            <Card title="本期分给谁" hint="应分金额">
              <HBars
                items={kinds.map((k) => ({
                  name: o.bill_kinds[k],
                  value: rows.filter((b) => b.kind === k).reduce((s, b) => s + b.amount, 0),
                }))}
                fmt={(v) => yuan(v, true)}
              />
            </Card>
            <Card title="怎么算">
              <KV
                items={{
                  服务商: '上月已完成（评价过）的服务单流水 × 签约比例（接入配置）',
                  小区物业: `小区内服务单流水 × ${o.property_rate * 100}%`,
                  扣减: 'SLA 确认的扣罚、判服务商责任的投诉赔付；每笔只扣一次',
                  锁定: '发给对方确认后不再重算；之后才确认的扣罚进下一期',
                  开发者等: '开发者、资产方、渠道的分润从各自模块导入（演示数据）',
                }}
              />
            </Card>
          </div>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...kinds.map((k) => ({ value: k, label: o.bill_kinds[k], filter: (b: Bill) => b.kind === k })),
        ]}
        search={(b) => `${b.no} ${b.party}`}
        searchHint="搜分润单号、对象"
        rows={rows}
        onRow={(b) => setSp({ id: String(b.id) }, { replace: true })}
        columns={[
          {
            title: '分润对象',
            render: (b) => (
              <>
                <span className="cell-title">{b.party}</span>
                <span className="cell-sub mono">{b.no}</span>
              </>
            ),
          },
          {
            title: '类型',
            render: (b) => (
              <>
                {o.bill_kinds[b.kind]}
                {b.source === 'import' && <span className="cell-sub">导入</span>}
              </>
            ),
            nowrap: true,
          },
          { title: '规则', render: (b) => <span className="sub">{b.rule}</span> },
          { title: '单量', render: (b) => b.orders, align: 'r' },
          { title: '流水', render: (b) => yuan(b.gross), align: 'r', nowrap: true },
          {
            title: '扣减',
            render: (b) => (b.deduct ? <span className="danger-text">-{yuan(b.deduct)}</span> : '—'),
            align: 'r',
          },
          { title: '应分', render: (b) => <b>{yuan(b.amount)}</b>, align: 'r', nowrap: true },
          { title: '状态', render: (b) => <Status map={statusMap(o.bill_status, TONES)} value={b.status} /> },
        ]}
      />
      {open && <BillSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={data.reload} />}
    </>
  );
}

function BillSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: FinanceOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/finance/bills/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/finance/bills/${id}/${a}`;
  return (
    <Sheet
      title={x ? x.party : '分润单'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.bill_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.settlement && (
              <button className="btn" onClick={() => navigate(`/finance/settle?id=${x.settlement?.id}`)}>
                看结算单 {x.settlement.no}
              </button>
            )}
            {me.can_write && x.status === 'confirm' && (
              <>
                <span className="muted small">模拟对方：</span>
                <ReasonButton
                  label="提异议"
                  title="模拟对方在门户提异议"
                  text="对方不认这个金额，要运营核实后重算再发。"
                  need="异议原因"
                  onOk={(r) => act(path('dispute'), { note: r }, '已记录异议')}
                />
                <button className="btn" onClick={() => act(path('confirm'), {}, '对方已确认，已生成结算单')}>
                  确认无误
                </button>
              </>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'calc' && x.source === 'orders' && (
              <button className="btn" onClick={() => act(path('recalc'), { note: '' }, '已按最新数据重算')}>
                重算这张
              </button>
            )}
            {me.can_write && x.status === 'calc' && (
              <button className="btn primary" onClick={() => act(path('send'), {}, '已发到合作方门户')}>
                发给对方确认
              </button>
            )}
            {me.can_write && x.status === 'dispute' && (
              <ReasonButton
                label="核实并重算"
                title="处理异议"
                text="按最新订单、扣罚、赔付重算这一张，回到「待发起确认」。"
                need="核实结果"
                primary
                onOk={(r) => act(path('recalc'), { note: r }, '已重算')}
              />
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
            <FlowStrip
              stages={stagesOf(o.bill_status, o.bill_stages)}
              current={stageOf(x)}
              failed={x.status === 'dispute'}
            />
            {x.dispute && x.status === 'dispute' && <div className="notice-bar danger mt">异议：{x.dispute}</div>}
            {x.status === 'calc' && x.amount <= 0 && (
              <div className="notice-bar danger mt">扣罚超过分成，应分不大于 0，不能发出，先核实。</div>
            )}
          </Section>
          <Section title="明细" extra={<span className="muted small">合计就是应分金额</span>}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>项目</th>
                    <th>说明</th>
                    <th className="r">金额</th>
                  </tr>
                </thead>
                <tbody>
                  {x.lines.map((l, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 明细行按生成顺序排，不会重排
                    <tr key={i}>
                      <td className="nowrap">
                        {o.line_kinds[l.kind]}
                        {l.ref && <span className="cell-sub">{l.ref}</span>}
                      </td>
                      <td className="sub">{l.note}</td>
                      <td className={`r nowrap${l.amount < 0 ? ' danger-text' : ''}`}>{yuan(l.amount)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td>
                      <b>应分</b>
                    </td>
                    <td />
                    <td className="r">
                      <b>{yuan(x.amount)}</b>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>
          <Section title="单据">
            <KV
              items={{
                分润单号: <span className="mono">{x.no}</span>,
                账期: x.period,
                对象类型: o.bill_kinds[x.kind],
                来源: x.source === 'import' ? <Tag tone="dim">来源模块导入</Tag> : '按服务单计算',
                规则: x.rule,
                单量: `${x.orders} 笔`,
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
