import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Sheet } from '../../../components/ui';
import { ASSET_OWNERS } from '../common';
import {
  FlowStrip,
  KV,
  ListPage,
  Meter,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Tag,
  Timeline,
  type Tone,
  useRows,
  yuan,
} from '../kit';

const STAGES: Stage[] = [
  { value: 'sign', label: '签约' },
  { value: 'debug', label: '接口联调' },
  { value: 'deploy', label: '设备投放' },
  { value: 'reconcile', label: '月度对账' },
  { value: 'settle', label: '分成结算' },
];
const STATUS: StatusMap = {
  sign: ['已签约', 'soft'],
  debug: ['联调中', 'solid'],
  deploy: ['投放中', 'solid'],
  reconcile: ['对账中', 'warn'],
  settle: ['本月已结算', 'ok'],
};
const API: Record<string, [string, Tone]> = {
  ok: ['推送正常', 'ok'],
  slow: ['推送延迟', 'warn'],
  down: ['推送中断', 'danger'],
  none: ['未接入', 'dim'],
};

interface Row {
  id: string;
  owner: string;
  project: string;
  devices: number;
  planned: number;
  online: number;
  share: number;
  fee: number;
  cycle: string;
  api: string;
  status: string;
  log: { title: string; meta: string; note?: string }[];
}

const p = (
  i: number,
  ownerIdx: number,
  project: string,
  devices: number,
  planned: number,
  online: number,
  share: number,
  fee: number,
  api: string,
  status: string,
): Row => {
  const k = STAGES.findIndex((s) => s.value === status);
  return {
    id: `ZC-${String(i).padStart(3, '0')}`,
    owner: ASSET_OWNERS[ownerIdx].name,
    project,
    devices,
    planned,
    online,
    share,
    fee,
    cycle: ownerIdx === 3 ? '按周对账，月结' : '自然月对账，次月 10 日前结算',
    api,
    status,
    log: [
      { title: '签订投放协议', meta: '2026-05 · 陈静', note: `资产方分成 ${share * 100}%` },
      ...(k >= 1
        ? [{ title: '设备数据接口联调', meta: '2026-06 · 技术对接', note: '设备状态、告警、用量按分钟推送' }]
        : []),
      ...(k >= 2 ? [{ title: `开始投放，计划 ${planned} 台`, meta: '2026-07 · 运营' }] : []),
      ...(k >= 3 ? [{ title: '生成 10 月对账单', meta: '11-01 02:00 · 系统', note: `设备服务费 ${yuan(fee)}` }] : []),
      ...(k >= 4 ? [{ title: '对方确认，计入分润单', meta: '11-04 · 合作方门户' }] : []),
    ],
  };
};

const INIT: Row[] = [
  p(1, 0, '澍园小区 门禁 + 烟感一期', 214, 214, 0.982, 0.4, 18600, 'ok', 'settle'),
  p(2, 0, '江景苑 门禁 + 烟感', 168, 180, 0.975, 0.4, 13900, 'ok', 'reconcile'),
  p(3, 0, '锦绣花园 水浸 + 烟感', 236, 260, 0.968, 0.4, 16400, 'slow', 'reconcile'),
  p(4, 0, '梧桐里 门禁改造', 42, 120, 0.952, 0.4, 2100, 'ok', 'deploy'),
  p(5, 1, '银发陪伴终端 · 澍园小区', 86, 100, 0.93, 0.5, 8600, 'ok', 'settle'),
  p(6, 1, '银发陪伴终端 · 汉阳老街社区', 64, 80, 0.906, 0.5, 6400, 'down', 'reconcile'),
  p(7, 1, '边缘节点 · 澍园 / 锦绣花园', 16, 16, 0.995, 0.6, 21800, 'ok', 'settle'),
  p(8, 1, '银发陪伴终端 · 梧桐里', 0, 60, 0, 0.5, 0, 'none', 'debug'),
  p(9, 2, '澍园物业 公共区域摄像头', 48, 48, 0.979, 0.3, 4300, 'ok', 'settle'),
  p(10, 2, '江景苑边缘节点', 4, 4, 0.99, 0.6, 3900, 'ok', 'reconcile'),
  p(11, 3, '四新机房 GPU 集群（闲时出租）', 40, 40, 0.998, 0.7, 52600, 'ok', 'settle'),
  p(12, 3, '社区边缘盒子二期', 0, 30, 0, 0.6, 0, 'none', 'sign'),
];
const due = (x: Row) => Math.round(x.fee * x.share);

/** 资产方对接：设备是资产方出钱投的，平台运营；按协议对账、分成，接口要稳定推送设备数据。 */
export default function AssetOwners() {
  const navigate = useNavigate();
  const [rows, patch] = useRows(INIT);
  const [open, setOpen] = useState<string | null>(null);
  const cur = rows.find((x) => x.id === open);
  const step = (x: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(x.id, { ...change, log: [...x.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const next: Record<string, [Partial<Row>, string, string]> = {
    sign: [{ status: 'debug' }, '开始接口联调', '已开始联调'],
    debug: [{ status: 'deploy', api: 'ok' }, '联调通过，开始投放', '接口已通，进入投放'],
    deploy: [{ status: 'reconcile' }, '生成本月对账单', '已生成对账单，发对方确认'],
    reconcile: [{ status: 'settle' }, '对方确认，计入分润单', '已计入资产方分润'],
  };

  return (
    <>
      <ListPage
        title="资产方对接"
        sub="设备由资产方出资投放、平台运营；每月按设备服务费对账，按协议比例分成，结算款进分润管理"
        stages={STAGES}
        stageOf={(x) => x.status}
        flowTitle="对接流程"
        stats={[
          { label: '资产方', value: ASSET_OWNERS.length, unit: '家', foot: `${rows.length} 个投放项目` },
          { label: '已投放设备', value: rows.reduce((s, x) => s + x.devices, 0).toLocaleString('zh-CN'), unit: '台' },
          {
            label: '本月应分成',
            value: yuan(rows.reduce((s, x) => s + due(x), 0)),
            foot: '10 月设备服务费 × 协议比例',
          },
          {
            label: '接口异常',
            value: rows.filter((x) => ['slow', 'down'].includes(x.api)).length,
            unit: '个',
            foot: '延迟或中断会影响对账',
          },
        ]}
        before={
          <Card title="按资产方汇总" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>资产方</th>
                    <th>类型</th>
                    <th className="r">项目</th>
                    <th className="r">投放设备</th>
                    <th>在线率</th>
                    <th className="r">本月应分成</th>
                    <th>接口</th>
                  </tr>
                </thead>
                <tbody>
                  {ASSET_OWNERS.map((o) => {
                    const mine = rows.filter((x) => x.owner === o.name);
                    const dev = mine.reduce((s, x) => s + x.devices, 0);
                    const on = dev ? mine.reduce((s, x) => s + x.online * x.devices, 0) / dev : 0;
                    const worst = ['down', 'slow', 'ok'].find((a) => mine.some((x) => x.api === a)) ?? 'none';
                    return (
                      <tr key={o.id}>
                        <td className="cell-title">{o.name}</td>
                        <td>{o.kind}</td>
                        <td className="r">{mine.length}</td>
                        <td className="r">{dev}</td>
                        <td>{dev ? <Meter value={on} /> : <span className="muted">—</span>}</td>
                        <td className="r">
                          <b>{yuan(mine.reduce((s, x) => s + due(x), 0))}</b>
                        </td>
                        <td>
                          <Tag tone={API[worst][1]}>{API[worst][0]}</Tag>
                        </td>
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
          ...ASSET_OWNERS.map((o) => ({ value: o.id, label: o.kind, filter: (x: Row) => x.owner === o.name })),
        ]}
        search={(x) => `${x.owner} ${x.project}`}
        searchHint="搜资产方、项目"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '投放项目',
            render: (x) => (
              <>
                <span className="cell-title">{x.project}</span>
                <span className="cell-sub">{x.owner}</span>
              </>
            ),
          },
          {
            title: '投放进度',
            render: (x) => <Meter value={x.devices} max={x.planned} text={`${x.devices}/${x.planned}`} />,
          },
          { title: '在线率', render: (x) => (x.devices ? `${(x.online * 100).toFixed(1)}%` : '—'), align: 'r' },
          { title: '分成比例', render: (x) => `${x.share * 100}%`, align: 'r' },
          { title: '本月应分', render: (x) => (x.fee ? <b>{yuan(due(x))}</b> : '—'), align: 'r', nowrap: true },
          { title: '接口', render: (x) => <Tag tone={API[x.api][1]}>{API[x.api][0]}</Tag> },
          { title: '状态', render: (x) => <Status map={STATUS} value={x.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.project}
          width={640}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {cur.status === 'settle' && (
                <button className="btn" onClick={() => navigate('/finance/profit')}>
                  看分润单
                </button>
              )}
              {['slow', 'down'].includes(cur.api) && (
                <button
                  className="btn"
                  onClick={() =>
                    step(cur, { api: 'ok' }, '接口恢复', '已通知资产方技术，接口恢复正常', '补推缺失时段数据')
                  }
                >
                  催修接口
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {next[cur.status] && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, next[cur.status][0], next[cur.status][1], next[cur.status][2])}
                >
                  {next[cur.status][1]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
            {cur.api === 'down' && (
              <div className="notice-bar danger mt">接口推送中断，中断期间的设备用量对不上，对账前要补推。</div>
            )}
          </Section>
          <Section title="协议条款">
            <KV
              items={{
                资产方: cur.owner,
                项目编号: <span className="mono">{cur.id}</span>,
                计划投放: `${cur.planned} 台`,
                已投放: `${cur.devices} 台`,
                分成比例: `资产方 ${cur.share * 100}%，平台 ${Math.round((1 - cur.share) * 100)}%`,
                对账周期: cur.cycle,
                运维责任: '平台负责日常运维，硬件质保内由资产方换新',
                协议期限: '2026-05 至 2029-04',
              }}
            />
          </Section>
          <Section title="对账单" extra={<span className="muted small">近 3 个月</span>}>
            <table className="table">
              <thead>
                <tr>
                  <th>月份</th>
                  <th className="r">设备服务费</th>
                  <th className="r">应分</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {['2026-10', '2026-09', '2026-08'].map((m, i) => {
                  const fee = Math.round(cur.fee * [1, 0.92, 0.85][i]);
                  return (
                    <tr key={m}>
                      <td>{m}</td>
                      <td className="r">{fee ? yuan(fee) : '—'}</td>
                      <td className="r">{fee ? yuan(Math.round(fee * cur.share)) : '—'}</td>
                      <td>
                        {!fee ? (
                          <Tag tone="dim">未产生</Tag>
                        ) : i === 0 ? (
                          <Status map={STATUS} value={cur.status === 'settle' ? 'settle' : 'reconcile'} />
                        ) : (
                          <Tag tone="ok">已结算</Tag>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>
          <Section title="接口日志">
            <Timeline
              items={
                cur.api === 'none'
                  ? [{ title: '还没接入', meta: '联调通过后开始推送', state: 'todo' }]
                  : [
                      {
                        title: '设备状态推送',
                        meta: '今天 10:42 · 1,024 条',
                        state: cur.api === 'down' ? 'bad' : 'done',
                      },
                      {
                        title:
                          cur.api === 'down'
                            ? '推送中断，重试 3 次失败'
                            : cur.api === 'slow'
                              ? '推送延迟 18 分钟'
                              : '用量数据推送',
                        meta: '今天 09:00',
                        state: cur.api === 'ok' ? 'done' : 'bad',
                      },
                      { title: '告警数据推送', meta: '昨天 23:59 · 36 条' },
                    ]
              }
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
    </>
  );
}
