import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, type FinanceOptions, FormButton, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

interface Settle {
  id: number;
  no: string;
  period: string;
  direction: 'in' | 'out';
  party: string;
  source: string;
  bill_id: number | null;
  system_amount: number;
  party_amount: number | null;
  channel_amount: number | null;
  match: boolean;
  status: string;
  diff_note: string;
  pay_ref: string;
  invoice_no: string;
}
interface Detail extends Settle {
  events: Ev[];
  bill: { id: number; no: string; status: string } | null;
}

const TONES = {
  draft: 'soft',
  recon: 'solid',
  diff: 'danger',
  approve: 'warn',
  pay: 'warn',
  invoice: 'solid',
  done: 'ok',
} as const;

// 有差异 = 对账这一步没过，流程上停在「对账中」
const stageOf = (s: Settle) => (s.status === 'diff' ? 'recon' : s.status);

const diffOf = (s: Settle) =>
  Math.max(
    ...[s.party_amount, s.channel_amount]
      .filter((a): a is number => a != null)
      .map((a) => Math.abs(a - s.system_amount)),
    0,
  );

/** 财务结算：应付来自分润单（对方确认后自动生成），应收来自订阅、Token、数据产品、闲时出租；三方对账一致 → 管理员审批 → 收付款 → 开票归档。 */
export default function Settlement() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const [period, setPeriod] = useState('');
  const opts = useLoad(() => api<FinanceOptions>('/api/finance/options'));
  const data = useLoad(
    () => api<{ period: string; rows: Settle[]; periods: string[] }>(`/api/finance/settlements?period=${period}`),
    [period],
  );
  const open = Number(sp.get('id')) || null;
  if (opts.error || data.error) return <LoadError error={opts.error || data.error} onRetry={data.reload} />;
  if (!opts.data || !data.data) return <Loading />;
  const o = opts.data;
  const { rows, periods, period: cur } = data.data;
  const sum = (dir: string) => rows.filter((s) => s.direction === dir).reduce((a, s) => a + s.system_amount, 0);
  const approver = o.approver_roles.includes(me.role);
  return (
    <>
      <ListPage
        live
        title="财务结算"
        sub="应付：分润单对方确认后自动生成；应收：订阅、Token、数据产品、闲时出租（演示导入）。平台账、对方确认、支付渠道三方一致才能审批；付完回写分润单「已到账」"
        actions={
          periods.length > 1 && (
            <Seg value={cur} onChange={setPeriod} items={periods.map((p) => ({ value: p, label: p }))} />
          )
        }
        stages={stagesOf(o.settle_status, o.settle_stages)}
        stageOf={stageOf}
        flowTitle={`结算流程（${cur}）`}
        stats={[
          {
            label: '应收',
            value: yuan(sum('in'), true),
            foot: `${rows.filter((s) => s.direction === 'in').length} 张`,
          },
          {
            label: '应付',
            value: yuan(sum('out'), true),
            foot: `${rows.filter((s) => s.direction === 'out').length} 张，来自分润单`,
          },
          {
            label: '对账差异',
            value: rows.filter((s) => s.status === 'diff').length,
            unit: '张',
            foot: '处理完才能提交审批',
          },
          {
            label: '待审批',
            value: rows.filter((s) => s.status === 'approve').length,
            unit: '张',
            foot: approver ? '你可以审批' : '要管理员（财务负责人）审批',
          },
        ]}
        before={
          <Card title="规则">
            <KV
              items={{
                三方对账: '平台账、对方确认金额、支付渠道实际金额（有的才比）一致才进审批',
                差异处理: '写清以哪方为准；平台账改了的，自动在对应分润单加一行「对账调整」',
                审批: '只有管理员（财务负责人）能批；运营能对账、处理差异',
                收付款: '金额必须和审批一致，填银行回单号；应付付完，分润单变「已到账」',
                开票: '应收开票给对方，应付收对方的票，填发票号归档',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'in', label: '应收', filter: (s) => s.direction === 'in' },
          { value: 'out', label: '应付', filter: (s) => s.direction === 'out' },
          { value: 'diff', label: '有差异', filter: (s) => !s.match },
        ]}
        search={(s) => `${s.no} ${s.party} ${s.source}`}
        searchHint="搜结算单号、对方"
        rows={rows}
        onRow={(s) => setSp({ id: String(s.id) }, { replace: true })}
        columns={[
          {
            title: '对方',
            render: (s) => (
              <>
                <span className="cell-title">{s.party}</span>
                <span className="cell-sub mono">{s.no}</span>
              </>
            ),
          },
          {
            title: '方向',
            render: (s) => <Tag tone={s.direction === 'in' ? 'ok' : 'soft'}>{o.settle_dirs[s.direction]}</Tag>,
          },
          { title: '来源', render: (s) => <span className="sub">{s.source}</span> },
          { title: '金额', render: (s) => <b>{yuan(s.system_amount)}</b>, align: 'r', nowrap: true },
          {
            title: '对账',
            render: (s) =>
              s.match ? <span className="sub">一致</span> : <span className="danger-text">差 {yuan(diffOf(s))}</span>,
            nowrap: true,
          },
          { title: '状态', render: (s) => <Status map={statusMap(o.settle_status, TONES)} value={s.status} /> },
        ]}
      />
      {open && (
        <SettleSheet
          id={open}
          o={o}
          approver={approver}
          onClose={() => setSp({}, { replace: true })}
          changed={data.reload}
        />
      )}
    </>
  );
}

function SettleSheet({
  id,
  o,
  approver,
  onClose,
  changed,
}: {
  id: number;
  o: FinanceOptions;
  approver: boolean;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/finance/settlements/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/finance/settlements/${id}/${a}`;
  const row = (label: string, v: number | null) => (
    <tr>
      <td>{label}</td>
      <td className="r">{v == null ? <span className="muted">还没有</span> : yuan(v)}</td>
      <td className={`r${v != null && Math.abs(v - (x?.system_amount ?? 0)) >= 0.005 ? ' danger-text' : ''}`}>
        {v == null ? '—' : Math.abs(v - (x?.system_amount ?? 0)) < 0.005 ? '一致' : yuan(v - (x?.system_amount ?? 0))}
      </td>
    </tr>
  );
  return (
    <Sheet
      title={x ? x.party : '结算单'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.settle_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.bill && (
              <button className="btn" onClick={() => navigate(`/finance/profit?id=${x.bill?.id}`)}>
                看分润单 {x.bill.no}
              </button>
            )}
            {me.can_write && x.direction === 'in' && ['draft', 'recon'].includes(x.status) && (
              <>
                {x.party_amount == null && (
                  <button className="btn" onClick={() => act(path('confirm'), {}, '客户已确认账单')}>
                    模拟：客户确认
                  </button>
                )}
                {x.channel_amount == null && (
                  <button className="btn" onClick={() => act(path('arrive'), {}, '已到账')}>
                    模拟：到账
                  </button>
                )}
              </>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'draft' && (
              <button className="btn primary" onClick={() => act(path('recon'), {}, '已拉取三方金额')}>
                开始对账
              </button>
            )}
            {me.can_write && x.status === 'recon' && (
              <button className="btn primary" onClick={() => act(path('reconcile'), {}, '对账完成')}>
                三方比对
              </button>
            )}
            {me.can_write && x.status === 'diff' && (
              <FormButton
                label="处理差异"
                title="处理对账差异"
                primary
                hint="三方会按选的那一方拉平；如果平台账变了，会在对应分润单加一行「对账调整」。"
                fields={[
                  {
                    key: 'basis',
                    label: '以哪方为准',
                    type: 'select',
                    options: (
                      [
                        ['system', `平台账 ${yuan(x.system_amount)}`],
                        x.party_amount != null ? ['party', `对方确认 ${yuan(x.party_amount)}`] : null,
                        x.channel_amount != null ? ['channel', `支付渠道 ${yuan(x.channel_amount)}`] : null,
                      ] as ([string, string] | null)[]
                    ).filter((a): a is [string, string] => !!a),
                  },
                  { key: 'note', label: '核实说明', type: 'textarea' },
                ]}
                onOk={(v) => act(path('resolve'), v, '差异已处理，提交审批')}
              />
            )}
            {me.can_write &&
              x.status === 'approve' &&
              (approver ? (
                <>
                  <ReasonButton
                    label="退回"
                    title="审批退回"
                    text="退回到对账中，重新核对。"
                    onOk={(r) => act(path('approve'), { ok: false, note: r }, '已退回')}
                  />
                  <button className="btn primary" onClick={() => act(path('approve'), { ok: true }, '审批通过')}>
                    审批通过
                  </button>
                </>
              ) : (
                <span className="muted small">等管理员（财务负责人）审批</span>
              ))}
            {me.can_write && x.status === 'pay' && (
              <FormButton
                label={x.direction === 'out' ? '登记付款' : '确认到账'}
                title={x.direction === 'out' ? '登记付款' : '确认到账'}
                primary
                hint="金额要和审批的一致；不一致的退回重新对账。"
                fields={[
                  { key: 'amount', label: '金额（元）', type: 'number', init: String(x.system_amount) },
                  { key: 'ref', label: '银行回单号 / 支付流水号', init: '' },
                ]}
                onOk={(v) =>
                  act(
                    path('pay'),
                    { amount: Number(v.amount), ref: v.ref },
                    x.direction === 'out' ? '已付款' : '已确认到账',
                  )
                }
              />
            )}
            {me.can_write && x.status === 'invoice' && (
              <FormButton
                label={x.direction === 'out' ? '收到发票，归档' : '开票并归档'}
                title="开票归档"
                primary
                fields={[{ key: 'ref', label: '发票号' }]}
                onOk={(v) => act(path('invoice'), { ref: v.ref }, '已归档')}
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
              stages={stagesOf(o.settle_status, o.settle_stages)}
              current={stageOf(x)}
              failed={x.status === 'diff'}
            />
          </Section>
          <Section title="三方对账">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>来源</th>
                    <th className="r">金额</th>
                    <th className="r">和平台账比</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>平台账</td>
                    <td className="r">{yuan(x.system_amount)}</td>
                    <td className="r">—</td>
                  </tr>
                  {row('对方确认', x.party_amount)}
                  {row(x.direction === 'out' ? '银行付款' : '支付渠道到账', x.channel_amount)}
                </tbody>
              </table>
            </div>
            {x.diff_note && (
              <div className={`notice-bar mt${x.status === 'diff' ? ' danger' : ''}`}>差异说明：{x.diff_note}</div>
            )}
          </Section>
          <Section title="结算信息">
            <KV
              items={{
                结算单号: <span className="mono">{x.no}</span>,
                账期: x.period,
                方向: o.settle_dirs[x.direction],
                来源: x.source,
                回单号: x.pay_ref || '—',
                发票号: x.invoice_no || '—',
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
