import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Confirm, Sheet } from '../../../components/ui';
import {
  FlowStrip,
  KV,
  ListPage,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Tag,
  Timeline,
  useRows,
  yuan,
} from '../kit';

/** 数据产品从设计到有人订阅的环节 */
const STAGES: Stage[] = [
  { value: 'design', label: '设计' },
  { value: 'compliance', label: '合规审查' },
  { value: 'desens', label: '脱敏验证' },
  { value: 'listed', label: '上架' },
  { value: 'subscribed', label: '订阅' },
];
const STATUS: StatusMap = {
  design: ['设计中', 'soft'],
  compliance: ['合规审查中', 'warn'],
  desens: ['脱敏验证中', 'warn'],
  listed: ['已上架', 'solid'],
  subscribed: ['有订阅', 'ok'],
  off: ['已下架', 'dim'],
};
const LEVEL: StatusMap = {
  L1: ['L1 汇总统计', 'ok'],
  L2: ['L2 小区级聚合', 'solid'],
  L3: ['L3 楼栋级聚合', 'warn'],
};

interface Row {
  id: string;
  name: string;
  desc: string;
  source: string;
  level: string;
  form: string;
  price: string;
  buyers: string[];
  status: string;
  /** 下架前停在哪一步 */
  at?: string;
  checks: { name: string; ok: boolean }[];
  log: { title: string; meta: string; note?: string }[];
}

const SEED: [string, string, string, string, string, string, string[], string][] = [
  [
    '社区人口结构指数',
    '各小区年龄、户型、常住/流动比例，每月更新',
    '居民档案（脱敏）',
    'L1',
    '¥3,000/月',
    'API + 月报',
    ['汉阳区民政局', '鲜邻生鲜'],
    'subscribed',
  ],
  [
    '居家养老需求热力',
    '各小区独居、高龄老人比例和服务需求热度',
    '居民档案、服务工单',
    'L2',
    '¥5,000/月',
    '热力图 + API',
    ['晴川颐养居家养老服务中心', '汉阳区民政局', '泰康之家（意向）'],
    'subscribed',
  ],
  [
    '家电维修需求预测',
    '未来 4 周各小区家电报修量预测（按品类）',
    '服务工单、设备数据',
    'L2',
    '¥1,800/月',
    'API',
    ['速修到家'],
    'subscribed',
  ],
  ['商户客流分析', '社区商户周边客流时段分布、到店转化', '门禁通行、订单', 'L1', '¥800/月/店', '看板', [], 'listed'],
  [
    '物业满意度指数',
    '各小区物业服务满意度、投诉热点',
    '满意度问卷、投诉',
    'L1',
    '¥2,000/季',
    '季报',
    ['澍园物业服务有限公司'],
    'subscribed',
  ],
  ['社区团购选品参考', '各小区高频购买品类、价格敏感度', '订单', 'L2', '¥1,200/月', 'API', [], 'desens'],
  [
    '电动车充电需求分布',
    '各楼栋电动车数量估算、夜间充电需求',
    '门禁通行、设备数据',
    'L3',
    '¥2,500/月',
    '报告',
    [],
    'compliance',
  ],
  ['儿童托育需求画像', '0～6 岁儿童家庭分布和托育意愿', '居民档案、问卷', 'L2', '待定', '报告', [], 'design'],
  [
    '老旧小区改造参考',
    '房龄、加装电梯意愿、维修工单密度',
    '房屋档案、工单',
    'L2',
    '¥8,000/次',
    '一次性报告',
    [],
    'compliance',
  ],
  ['居民出行时段画像', '早晚高峰出行人数，按楼栋', '门禁通行', 'L3', '¥1,500/月', 'API', [], 'off'],
];

function make(): Row[] {
  return SEED.map(([name, desc, source, level, price, form, buyers, status], i) => {
    const reached = STAGES.findIndex((s) => s.value === (status === 'off' ? 'listed' : status));
    return {
      id: `DP-${String(i + 1).padStart(3, '0')}`,
      name,
      desc,
      source,
      level,
      form,
      price,
      buyers,
      status,
      at: status === 'off' ? 'listed' : undefined,
      checks: [
        { name: '不含姓名、手机号、身份证号', ok: reached >= 2 },
        { name: '最小统计单元 ≥ 20 户（防止反推到个人）', ok: reached >= 3 && level !== 'L3' },
        { name: '重识别攻击测试', ok: reached >= 3 },
      ],
      log: [
        { title: '立项设计', meta: `10-${String(3 + i).padStart(2, '0')} · 王晓`, note: desc },
        ...(reached >= 1 ? [{ title: '提交合规审查', meta: '王晓' }] : []),
        ...(reached >= 2
          ? [{ title: '合规审查通过', meta: '法务 · 周律师', note: '依据居民授权协议第 4 条，只出聚合结果' }]
          : []),
        ...(reached >= 3 ? [{ title: '脱敏验证通过，上架', meta: '数据组' }] : []),
        ...(buyers.length ? [{ title: `${buyers[0]} 订阅`, meta: '合作方门户' }] : []),
        ...(status === 'off'
          ? [{ title: '下架', meta: '11-02 · 陈静', note: '楼栋级出行数据可能反推到个人，暂停' }]
          : []),
      ],
    };
  });
}

const stageOf = (r: Row) => (r.status === 'off' ? (r.at ?? 'listed') : r.status);

/** 数据产品：用脱敏后的社区数据做成产品给政府、服务商、商户订阅。 */
export default function DataProducts() {
  const [rows, patch] = useRows(make);
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const cur = rows.find((r) => r.id === open);

  const step = (r: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(r.id, { ...change, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const passAll = (r: Row) => r.checks.map((c) => ({ ...c, ok: true }));

  return (
    <>
      <ListPage
        title="数据产品"
        sub="只卖聚合后的统计结果，不卖居民明细；每个产品上架前都要过合规审查和脱敏验证"
        stages={STAGES}
        stageOf={stageOf}
        flowTitle="数据产品流程"
        stats={[
          {
            label: '已上架',
            value: rows.filter((r) => ['listed', 'subscribed'].includes(r.status)).length,
            unit: '个',
          },
          {
            label: '订阅方',
            value: new Set(rows.flatMap((r) => r.buyers)).size,
            unit: '家',
            foot: '政府、服务商、物业、商户',
          },
          { label: '10 月数据产品收入', value: yuan(36800), foot: '按订阅确认' },
          {
            label: '审查 / 验证中',
            value: rows.filter((r) => ['compliance', 'desens'].includes(r.status)).length,
            unit: '个',
          },
        ]}
        before={
          <Card title="上架要过的三道关">
            <KV
              items={{
                合规审查: '数据来源有居民授权，用途和授权一致；法务签字',
                脱敏验证: '去掉直接标识；最小统计单元不少于 20 户，防止反推到个人',
                上架后: '订阅方只能拿到聚合结果；访问记录进授权审计，异常可随时下架',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'sold', label: '有订阅', filter: (r: Row) => r.buyers.length > 0 },
          { value: 'flow', label: '上架前', filter: (r: Row) => ['design', 'compliance', 'desens'].includes(r.status) },
        ]}
        search={(r) => `${r.id} ${r.name} ${r.buyers.join(' ')}`}
        searchHint="搜产品、订阅方"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '数据产品',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">{r.desc}</span>
              </>
            ),
          },
          { title: '来源', render: (r) => <span className="sub">{r.source}</span> },
          { title: '脱敏等级', render: (r) => <Status map={LEVEL} value={r.level} /> },
          { title: '形式', render: (r) => r.form, nowrap: true },
          { title: '价格', render: (r) => r.price, nowrap: true },
          { title: '订阅', render: (r) => (r.buyers.length ? `${r.buyers.length} 家` : '—'), align: 'r' },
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
              {['listed', 'subscribed'].includes(cur.status) && (
                <button className="btn danger" onClick={() => setOff(true)}>
                  下架
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'design' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'compliance' }, '提交合规审查', '已提交合规审查')}
                >
                  提交合规审查
                </button>
              )}
              {cur.status === 'compliance' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(
                      cur,
                      { status: 'desens', checks: cur.checks.map((c, i) => (i === 0 ? { ...c, ok: true } : c)) },
                      '合规审查通过',
                      '合规通过，开始脱敏验证',
                    )
                  }
                >
                  合规审查通过
                </button>
              )}
              {cur.status === 'desens' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(
                      cur,
                      { status: 'listed', checks: passAll(cur), level: cur.level === 'L3' ? 'L2' : cur.level },
                      '脱敏验证通过，上架',
                      '已上架到合作方门户',
                      cur.level === 'L3' ? '统计单元从楼栋放大到小区（L3 → L2）' : undefined,
                    )
                  }
                >
                  脱敏通过，上架
                </button>
              )}
              {cur.status === 'listed' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(
                      cur,
                      { status: 'subscribed', buyers: [...cur.buyers, '汉阳区商务局'] },
                      '汉阳区商务局 订阅',
                      '有新订阅',
                      '演示：模拟合作方在门户下单',
                    )
                  }
                >
                  模拟有人订阅
                </button>
              )}
              {cur.status === 'off' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(cur, { status: 'compliance', at: undefined }, '整改后重新审查', '已重新提交合规审查')
                  }
                >
                  整改后重新审查
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(cur)} failed={cur.status === 'off'} />
          </Section>
          <Section title="产品信息">
            <KV
              items={{
                编号: <span className="mono">{cur.id}</span>,
                说明: cur.desc,
                数据来源: cur.source,
                脱敏等级: <Status map={LEVEL} value={cur.level} />,
                交付形式: cur.form,
                价格: cur.price,
              }}
            />
          </Section>
          <Section
            title="脱敏检查"
            extra={
              <button className="link small" onClick={() => navigate('/model/audit')}>
                看访问记录
              </button>
            }
          >
            <div className="stack">
              {cur.checks.map((c) => (
                <div key={c.name} className="row">
                  <span className="grow">{c.name}</span>
                  <Tag tone={c.ok ? 'ok' : 'dim'}>{c.ok ? '通过' : '未验证'}</Tag>
                </div>
              ))}
            </div>
          </Section>
          <Section
            title={`订阅方（${cur.buyers.length}）`}
            extra={
              cur.buyers.length > 0 && (
                <button className="link small" onClick={() => navigate('/finance/settle')}>
                  看结算
                </button>
              )
            }
          >
            {cur.buyers.length ? (
              <div className="chips">
                {cur.buyers.map((b) => (
                  <Tag key={b} tone="soft">
                    {b}
                  </Tag>
                ))}
              </div>
            ) : (
              <p className="muted small">还没有订阅</p>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {cur && off && (
        <Confirm
          title={`下架「${cur.name}」`}
          text="下架后订阅方立即无法再取数，本月按天折算退款。"
          okText="下架"
          danger
          need="下架原因"
          onClose={() => setOff(false)}
          onOk={(reason) => {
            step(cur, { status: 'off', at: stageOf(cur) }, '下架', '已下架，已通知订阅方', reason);
            return Promise.resolve(true);
          }}
        />
      )}
    </>
  );
}
