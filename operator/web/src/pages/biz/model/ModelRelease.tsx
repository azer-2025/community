import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Confirm, Field, Modal, Sheet } from '../../../components/ui';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, type StatusMap, Timeline, useRows } from '../kit';

/** 一个模型从接入到全量（或下线）的环节 */
const STAGES: Stage[] = [
  { value: 'eval', label: '接入评估' },
  { value: 'safety', label: '安全评估 / 备案核对' },
  { value: 'gray', label: '灰度' },
  { value: 'full', label: '全量' },
  { value: 'off', label: '下线' },
];
const STATUS: StatusMap = {
  eval: ['评估中', 'soft'],
  safety: ['安全评估中', 'warn'],
  gray: ['灰度中', 'warn'],
  full: ['全量', 'ok'],
  off: ['已下线', 'dim'],
};

interface Row {
  id: string;
  name: string;
  provider: string;
  use: string;
  /** 每千 token 价格（元）：输入 / 输出；向量模型只有输入 */
  price: [number, number];
  /** 灰度流量比例（0～100） */
  traffic: number;
  latency: number;
  uptime: number;
  filing: string;
  status: string;
  /** 紧急下线的原因 */
  reason?: string;
  log: { title: string; meta: string; note?: string }[];
}

const SEED: [string, string, string, [number, number], number, number, number, string, string][] = [
  [
    'DeepSeek-V3',
    '深度求索（官方 API）',
    '对话主模型',
    [0.002, 0.008],
    60,
    1.6,
    0.996,
    '已备案 · 网信算备 110108…',
    'full',
  ],
  [
    '通义千问 Qwen-Plus',
    '阿里云百炼',
    '对话主模型（备用）',
    [0.0008, 0.002],
    40,
    1.2,
    0.999,
    '已备案 · 网信算备 330110…',
    'full',
  ],
  ['Qwen3.5 4B（本地）', '本机 Ollama', '离线兜底 / 敏感数据', [0, 0], 5, 2.8, 0.982, '本地部署，不出内网', 'gray'],
  ['bge-m3', '本地部署', '知识库向量检索', [0, 0], 100, 0.08, 0.999, '本地部署，不出内网', 'full'],
  [
    'DeepSeek-R1',
    '深度求索（官方 API）',
    '复杂推理（政策计算）',
    [0.004, 0.016],
    10,
    6.5,
    0.991,
    '已备案 · 网信算备 110108…',
    'gray',
  ],
  [
    '通义千问 Qwen-Max',
    '阿里云百炼',
    '运营报告生成',
    [0.0024, 0.0096],
    0,
    3.1,
    0.998,
    '已备案 · 网信算备 330110…',
    'safety',
  ],
  ['Qwen-VL-Plus', '阿里云百炼', '报修图片识别', [0.0015, 0.0045], 0, 2.2, 0.997, '备案核对中', 'eval'],
  ['paraformer 语音识别', '阿里云百炼', '老人语音转文字', [0.00024, 0], 30, 0.6, 0.998, '已备案', 'gray'],
  ['GLM-4-Air', '智谱', '对话主模型（候选）', [0.0005, 0.0005], 0, 1.9, 0.993, '已备案', 'eval'],
  ['ERNIE-Speed', '百度千帆', '旧版对话模型', [0.0004, 0.0008], 0, 2.4, 0.989, '已备案', 'off'],
];

function make(): Row[] {
  return SEED.map(([name, provider, use, price, traffic, latency, uptime, filing, status], i) => ({
    id: `MD-${String(i + 1).padStart(3, '0')}`,
    name,
    provider,
    use,
    price,
    traffic,
    latency,
    uptime,
    filing,
    status,
    reason: status === 'off' ? '10 月起换成 DeepSeek-V3，旧模型停用' : undefined,
    log: [
      { title: '接入评估', meta: `10-1${i % 9} · 运维`, note: '跑基准问答集、测延迟和价格' },
      ...(status !== 'eval' ? [{ title: '安全评估、核对备案号', meta: '合规 · 陈静' }] : []),
      ...(['gray', 'full', 'off'].includes(status)
        ? [{ title: '开始灰度', meta: '李运营', note: '先给 10% 流量' }]
        : []),
      ...(['full', 'off'].includes(status) ? [{ title: '灰度一周没问题，全量', meta: '李运营' }] : []),
      ...(status === 'off'
        ? [{ title: '下线', meta: '10-01 · 李运营', note: '10 月起换成 DeepSeek-V3，旧模型停用' }]
        : []),
    ],
  }));
}

const money = (v: number) => (v ? `¥${v}` : '免费');

/** 模型上线：接入的大模型和向量模型，评估、安全核对、灰度、全量、下线。 */
export default function ModelRelease() {
  const [rows, patch] = useRows(make);
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const [traffic, setTraffic] = useState<string | null>(null);
  const [kill, setKill] = useState(false);
  const cur = rows.find((r) => r.id === open);

  const step = (r: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(r.id, { ...change, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);

  return (
    <>
      <ListPage
        title="模型上线"
        sub="新模型先评估效果和价格，再核对安全评估和备案，灰度一部分流量没问题才全量；出问题可以一键下线"
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="模型上线流程"
        stats={[
          {
            label: '在用模型',
            value: rows.filter((r) => ['gray', 'full'].includes(r.status)).length,
            unit: '个',
            foot: '含灰度',
          },
          { label: '评估中', value: rows.filter((r) => ['eval', 'safety'].includes(r.status)).length, unit: '个' },
          { label: '主模型平均响应', value: '1.4', unit: '秒', foot: '近 24 小时' },
          { label: '可用率', value: '99.7%', foot: '主模型加权' },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'chat', label: '对话', filter: (r: Row) => r.use.includes('对话') },
          { value: 'local', label: '本地部署', filter: (r: Row) => r.provider.includes('本') },
          { value: 'cloud', label: '云端 API', filter: (r: Row) => !r.provider.includes('本') },
        ]}
        search={(r) => `${r.name} ${r.provider} ${r.use}`}
        searchHint="搜模型、提供方"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '模型',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">{r.provider}</span>
              </>
            ),
          },
          { title: '用途', render: (r) => <span className="sub">{r.use}</span> },
          {
            title: '单价（每千 token）',
            render: (r) => (r.price[1] ? `${money(r.price[0])} / ${money(r.price[1])}` : money(r.price[0])),
            nowrap: true,
          },
          {
            title: '流量占比',
            render: (r) =>
              ['gray', 'full'].includes(r.status) ? (
                <Meter value={r.traffic} max={100} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '响应', render: (r) => `${r.latency} 秒`, align: 'r', nowrap: true },
          {
            title: '可用率',
            render: (r) => <span className={r.uptime < 0.99 ? 'danger-text' : ''}>{(r.uptime * 100).toFixed(1)}%</span>,
            align: 'r',
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.name}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {['gray', 'full'].includes(cur.status) && (
                <button className="btn danger" onClick={() => setKill(true)}>
                  紧急下线
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'eval' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'safety' }, '评估通过，转安全评估', '已转安全评估')}
                >
                  评估通过
                </button>
              )}
              {cur.status === 'safety' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(cur, { status: 'gray', traffic: 10 }, '安全核对通过，开始灰度', '已开始灰度，先给 10% 流量')
                  }
                >
                  核对通过，开始灰度
                </button>
              )}
              {cur.status === 'gray' && (
                <>
                  <button className="btn" onClick={() => setTraffic(String(cur.traffic))}>
                    调整灰度比例
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => step(cur, { status: 'full' }, '全量', '已全量，按路由权重分流')}
                  >
                    推进全量
                  </button>
                </>
              )}
              {cur.status === 'off' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'eval', reason: undefined }, '重新评估', '已重新进入评估')}
                >
                  重新评估
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
            {cur.reason && <div className="notice-bar mt">下线原因：{cur.reason}</div>}
          </Section>
          <Section
            title="基本信息"
            extra={
              <button className="link small" onClick={() => navigate('/compute/pricing')}>
                看 Token 定价
              </button>
            }
          >
            <KV
              items={{
                编号: <span className="mono">{cur.id}</span>,
                提供方: cur.provider,
                用途: cur.use,
                输入单价: `${money(cur.price[0])} / 千 token`,
                输出单价: cur.price[1] ? `${money(cur.price[1])} / 千 token` : '—',
                流量占比: ['gray', 'full'].includes(cur.status) ? `${cur.traffic}%` : '—',
                平均响应: `${cur.latency} 秒`,
                可用率: `${(cur.uptime * 100).toFixed(1)}%`,
                备案: cur.filing,
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {cur && traffic !== null && (
        <Modal
          title="调整灰度比例"
          width={420}
          onClose={() => setTraffic(null)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!(Number(traffic) > 0 && Number(traffic) < 100)}
                onClick={() => {
                  step(cur, { traffic: Number(traffic) }, `灰度比例 ${cur.traffic}% → ${traffic}%`, '已调整灰度比例');
                  close();
                }}
              >
                保存
              </button>
            </>
          )}
        >
          <Field label="给这个模型的流量（%）" help="1～99；要 100% 请点「推进全量」">
            <input
              className="input"
              inputMode="numeric"
              value={traffic}
              onChange={(e) => setTraffic(e.target.value.replace(/\D/g, '').slice(0, 2))}
              autoFocus
            />
          </Field>
        </Modal>
      )}
      {cur && kill && (
        <Confirm
          title={`紧急下线「${cur.name}」`}
          text="下线后这个模型的流量立即切到备用模型；用它的智能体会自动换模型，不用停服。"
          okText="下线"
          danger
          need="下线原因"
          onClose={() => setKill(false)}
          onOk={(reason) => {
            step(cur, { status: 'off', traffic: 0, reason }, '紧急下线', '已下线，流量切到备用模型', reason);
            return Promise.resolve(true);
          }}
        />
      )}
    </>
  );
}
