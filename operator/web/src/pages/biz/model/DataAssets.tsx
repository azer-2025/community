import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Sheet } from '../../../components/ui';
import {
  FlowStrip,
  KV,
  ListPage,
  Meter,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Timeline,
  useRows,
  yuan,
} from '../kit';

/** 数据资源入表的环节（参照财政部《企业数据资源相关会计处理暂行规定》） */
const STAGES: Stage[] = [
  { value: 'inventory', label: '资源盘点' },
  { value: 'rights', label: '确权' },
  { value: 'compliance', label: '合规评估' },
  { value: 'cost', label: '成本计量' },
  { value: 'booked', label: '入表' },
  { value: 'later', label: '后续计量' },
];
const STATUS: StatusMap = {
  inventory: ['盘点中', 'soft'],
  rights: ['确权中', 'warn'],
  compliance: ['合规评估中', 'warn'],
  cost: ['成本归集中', 'solid'],
  booked: ['已入表', 'ok'],
  later: ['后续计量中', 'ok'],
};
type Account = '无形资产' | '存货';
type Cost = { collect: number; storage: number; govern: number; labor: number };
const COST_NAME: [keyof Cost, string][] = [
  ['collect', '采集'],
  ['storage', '存储算力'],
  ['govern', '清洗治理'],
  ['labor', '人工'],
];

interface Row {
  id: string;
  name: string;
  desc: string;
  owner: string;
  volume: string;
  cost: Cost;
  /** 第三方评估价值（参考，不作为入账金额） */
  value: number;
  account: Account;
  /** 入表后已摊销月数（无形资产按 5 年直线摊销） */
  months: number;
  status: string;
  log: { title: string; meta: string; note?: string }[];
}

const SEED: [string, string, string, string, Cost, number, Account, string, number][] = [
  [
    '居民服务工单库',
    '报修、投诉、养老上门等工单，2024 年起',
    '平台自有（服务过程产生）',
    '41.2 万条',
    { collect: 82000, storage: 36000, govern: 54000, labor: 96000 },
    1200000,
    '无形资产',
    'later',
    3,
  ],
  [
    '设备运行数据',
    '门禁、烟感、水浸、智能药盒运行记录',
    '与楚安智能共有（协议约定）',
    '2.6 亿条',
    { collect: 120000, storage: 98000, govern: 42000, labor: 60000 },
    900000,
    '无形资产',
    'booked',
    0,
  ],
  [
    '智能体对话语料库',
    '脱敏后的居民问答对话，用于评测和优化',
    '居民授权使用',
    '86 万轮',
    { collect: 18000, storage: 22000, govern: 88000, labor: 120000 },
    1500000,
    '无形资产',
    'cost',
    0,
  ],
  [
    '社区人口结构数据集',
    '汇总统计，已做成数据产品对外订阅',
    '平台自有（脱敏聚合）',
    '6 个小区',
    { collect: 12000, storage: 3000, govern: 26000, labor: 40000 },
    380000,
    '存货',
    'booked',
    0,
  ],
  [
    '商户交易流水',
    '社区商户订单与核销记录',
    '与商户共有',
    '12.8 万笔',
    { collect: 9000, storage: 6000, govern: 15000, labor: 22000 },
    160000,
    '存货',
    'compliance',
    0,
  ],
  [
    '居民满意度问卷',
    '季度问卷与回访记录',
    '平台自有',
    '1.9 万份',
    { collect: 24000, storage: 2000, govern: 8000, labor: 30000 },
    120000,
    '无形资产',
    'rights',
    0,
  ],
  [
    '网格走访记录',
    '网格员入户走访记录',
    '街道所有，平台代管',
    '3.4 万条',
    { collect: 0, storage: 4000, govern: 6000, labor: 0 },
    0,
    '无形资产',
    'inventory',
    0,
  ],
  [
    '知识库政策文档',
    '整理过的社区政策、办事指南',
    '平台自有（整理加工）',
    '1,260 篇',
    { collect: 6000, storage: 1000, govern: 38000, labor: 72000 },
    260000,
    '无形资产',
    'later',
    6,
  ],
];

const total = (c: Cost) => c.collect + c.storage + c.govern + c.labor;

function make(): Row[] {
  return SEED.map(([name, desc, owner, volume, cost, value, account, status, months], i) => {
    const at = STAGES.findIndex((s) => s.value === status);
    return {
      id: `DA-${String(i + 1).padStart(3, '0')}`,
      name,
      desc,
      owner,
      volume,
      cost,
      value,
      account,
      months,
      status,
      log: [
        { title: '列入数据资源目录', meta: `09-${10 + i} · 数据组` },
        ...(at >= 1 ? [{ title: '提交确权材料', meta: '数据组', note: owner }] : []),
        ...(at >= 2 ? [{ title: '权属确认', meta: '法务 · 周律师' }] : []),
        ...(at >= 3 ? [{ title: '合规评估通过', meta: '合规 · 陈静', note: '来源合法、有授权，可持续使用' }] : []),
        ...(at >= 4 ? [{ title: '成本归集完成，入表', meta: '财务', note: `${account} · ${yuan(total(cost))}` }] : []),
        ...(at >= 5 ? [{ title: `已摊销 ${months} 个月`, meta: '财务 · 每月月末' }] : []),
      ],
    };
  });
}

/** 数据资产入表：把平台的数据资源盘点、确权、评估后，按归集的成本记进资产负债表。 */
export default function DataAssets() {
  const [rows, patch] = useRows(make);
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const cur = rows.find((r) => r.id === open);
  const booked = rows.filter((r) => ['booked', 'later'].includes(r.status));
  const sumBy = (a: Account) => booked.filter((r) => r.account === a).reduce((s, r) => s + total(r.cost), 0);

  const step = (r: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(r.id, { ...change, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const next = (r: Row) => STAGES[STAGES.findIndex((s) => s.value === r.status) + 1];
  const ACTION: Record<string, string> = {
    inventory: '提交确权',
    rights: '权属确认',
    compliance: '合规评估通过',
    cost: '成本归集完成，入表',
    booked: '开始后续计量',
  };

  return (
    <>
      <ListPage
        title="数据资产入表"
        sub="按财政部《企业数据资源相关会计处理暂行规定》：自用的记无形资产、对外出售的记存货，按实际归集的成本入账，不按评估价"
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="入表流程"
        stats={[
          { label: '数据资源', value: rows.length, unit: '项' },
          {
            label: '已入表',
            value: booked.length,
            unit: '项',
            foot: `账面 ${yuan(sumBy('无形资产') + sumBy('存货'), true)}`,
          },
          { label: '无形资产 · 数据资源', value: yuan(sumBy('无形资产'), true), foot: '5 年直线摊销' },
          { label: '存货 · 数据资源', value: yuan(sumBy('存货'), true), foot: '出售时结转成本' },
        ]}
        before={
          <Card title="入表要满足的条件">
            <KV
              items={{
                确权: '数据来源清楚，平台有持有权、使用权或经营权',
                合规: '采集有居民授权或法定依据，不含不能用的敏感信息',
                能带来收益: '自用能降本增效，或做成数据产品能卖出去',
                成本能可靠计量: '采集、存储、治理、人工成本能单独归集',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'ia', label: '无形资产', filter: (r: Row) => r.account === '无形资产' },
          { value: 'inv', label: '存货', filter: (r: Row) => r.account === '存货' },
        ]}
        search={(r) => `${r.id} ${r.name} ${r.owner}`}
        searchHint="搜数据资源"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '数据资源',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.volume} · {r.desc}
                </span>
              </>
            ),
          },
          { title: '权属', render: (r) => <span className="sub">{r.owner}</span> },
          { title: '拟入表科目', render: (r) => r.account, nowrap: true },
          { title: '归集成本', render: (r) => yuan(total(r.cost)), align: 'r', nowrap: true },
          {
            title: '评估价值（参考）',
            render: (r) => (r.value ? yuan(r.value, true) : <span className="muted">—</span>),
            align: 'r',
            nowrap: true,
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.name}
          width={620}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'later' && cur.account === '存货' ? (
                <button
                  className="btn primary"
                  onClick={() => step(cur, {}, '期末减值测试', '未发现减值', '可变现净值高于账面成本')}
                >
                  期末减值测试
                </button>
              ) : cur.status === 'later' ? (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(
                      cur,
                      { months: cur.months + 1 },
                      `计提第 ${cur.months + 1} 个月摊销`,
                      `已计提摊销 ${yuan(Math.round(total(cur.cost) / 60))}`,
                    )
                  }
                >
                  计提本月摊销
                </button>
              ) : (
                next(cur) && (
                  <button
                    className="btn primary"
                    onClick={() =>
                      step(cur, { status: next(cur).value }, ACTION[cur.status], `已进入「${next(cur).label}」`)
                    }
                  >
                    {ACTION[cur.status]}
                  </button>
                )
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="资源信息">
            <KV
              items={{
                编号: <span className="mono">{cur.id}</span>,
                内容: cur.desc,
                规模: cur.volume,
                权属: cur.owner,
                拟入表科目: `${cur.account} · 数据资源`,
                评估价值: cur.value ? `${yuan(cur.value)}（只作参考，不入账）` : '未评估',
              }}
            />
          </Section>
          <Section title="成本构成" extra={<b>{yuan(total(cur.cost))}</b>}>
            <div className="stack">
              {COST_NAME.map(([k, name]) => (
                <div key={k} className="row">
                  <span style={{ width: 72 }} className="sub">
                    {name}
                  </span>
                  <div className="grow">
                    <Meter value={cur.cost[k]} max={total(cur.cost) || 1} text={yuan(cur.cost[k])} />
                  </div>
                </div>
              ))}
            </div>
            <p className="muted small mt">
              依据：只归集能直接对应到这项数据的支出；存储算力按占用比例从
              <button className="link" onClick={() => navigate('/compute/usage')}>
                算力利用率
              </button>
              分摊，人工按工时单记录。
            </p>
          </Section>
          {['booked', 'later'].includes(cur.status) && cur.account === '无形资产' && (
            <Section title="后续计量">
              <KV
                items={{
                  摊销方式: '5 年直线法',
                  月摊销额: yuan(Math.round(total(cur.cost) / 60)),
                  已摊销: `${cur.months} 个月`,
                  账面净值: yuan(Math.round(total(cur.cost) * (1 - cur.months / 60))),
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
    </>
  );
}
