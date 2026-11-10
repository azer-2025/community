import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Confirm, Field, Modal, Sheet } from '../../../components/ui';
import { ASSET_OWNERS, DEVELOPERS } from '../common';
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

/** 供给：闲时可出租的算力（资产方的设备，平台代运营） */
const SUPPLY = [
  {
    id: 's1',
    name: '江城算力 · 四新机房 A 区',
    owner: ASSET_OWNERS[3].name,
    gpu: 'L20 48G',
    cards: 16,
    window: '00:00-07:00',
    floor: 3.2,
  },
  {
    id: 's2',
    name: '江城算力 · 四新机房 B 区',
    owner: ASSET_OWNERS[3].name,
    gpu: 'A10 24G',
    cards: 24,
    window: '23:00-07:00',
    floor: 1.8,
  },
  {
    id: 's3',
    name: '澍园小区边缘节点',
    owner: ASSET_OWNERS[1].name,
    gpu: 'RTX 4090 24G',
    cards: 8,
    window: '01:00-06:00',
    floor: 1.5,
  },
  {
    id: 's4',
    name: '锦绣花园边缘节点',
    owner: ASSET_OWNERS[1].name,
    gpu: 'RTX 4090 24G',
    cards: 8,
    window: '01:00-06:00',
    floor: 1.5,
  },
  {
    id: 's5',
    name: '江景苑边缘节点',
    owner: ASSET_OWNERS[2].name,
    gpu: 'RTX 4090 24G',
    cards: 4,
    window: '00:30-06:30',
    floor: 1.4,
  },
] as const;
const supplyOf = (id?: string) => SUPPLY.find((s) => s.id === id);
/** 结算时资产方拿 70%，平台撮合服务费 30% */
const OWNER_SHARE = 0.7;

const STAGES: Stage[] = [
  { value: 'list', label: '需求挂单' },
  { value: 'match', label: '撮合' },
  { value: 'lock', label: '锁定资源' },
  { value: 'run', label: '执行' },
  { value: 'accept', label: '验收' },
  { value: 'settle', label: '结算' },
];
const STATUS: StatusMap = {
  list: ['待撮合', 'soft'],
  match: ['已撮合', 'solid'],
  lock: ['资源已锁定', 'solid'],
  run: ['执行中', 'warn'],
  accept: ['待验收', 'warn'],
  settle: ['已结算', 'ok'],
  cancel: ['已取消', 'dim'],
};

interface Row {
  id: string;
  buyer: string;
  task: string;
  kind: '训练' | '推理' | '渲染' | '评测';
  gpu: string;
  cards: number;
  hours: number;
  price: number;
  date: string;
  supply?: string;
  status: string;
  log: { title: string; meta: string; note?: string }[];
}
/** 任务要跑几晚：训练要连续多晚，渲染、推理少一些 */
const NIGHTS: Record<Row['kind'], number> = { 训练: 7, 推理: 3, 渲染: 2, 评测: 1 };
const cardHours = (x: Row) => x.cards * x.hours * NIGHTS[x.kind];
const amount = (x: Row) => Math.round(cardHours(x) * x.price);

const d = (
  id: string,
  buyer: string,
  task: string,
  kind: Row['kind'],
  gpu: string,
  cards: number,
  hours: number,
  price: number,
  date: string,
  status: string,
  supply?: string,
): Row => {
  const i = STAGES.findIndex((s) => s.value === status);
  const at = (k: number) => i >= k || (status === 'cancel' && k === 0);
  const s = supplyOf(supply);
  return {
    id,
    buyer,
    task,
    kind,
    gpu,
    cards,
    hours,
    price,
    date,
    supply,
    status,
    log: [
      {
        title: '需求方挂单',
        meta: '合作方门户',
        note: `${gpu} × ${cards} 卡，每晚 ${hours} 小时 × ${NIGHTS[kind]} 晚，出价 ¥${price}/卡时`,
      },
      ...(at(1) && s ? [{ title: `撮合到「${s.name}」`, meta: '系统按显卡型号、时间窗、价格匹配' }] : []),
      ...(at(2) ? [{ title: '锁定资源', meta: '闲时窗口内不再接社区推理之外的任务' }] : []),
      ...(at(3) ? [{ title: '开始执行', meta: `${date.slice(5)} ${s?.window.slice(0, 5) ?? '00:00'}` }] : []),
      ...(at(4) ? [{ title: '任务完成，等需求方验收', meta: `${date.slice(5)} 06:40 · 系统` }] : []),
      ...(at(5)
        ? [
            {
              title: '验收通过并结算',
              meta: `${date.slice(5)} 10:15`,
              note: `资产方得 ${OWNER_SHARE * 100}%，计入下期分润`,
            },
          ]
        : []),
      ...(status === 'cancel' ? [{ title: '需求方取消', meta: '撮合前取消，不收费' }] : []),
    ],
  };
};

const INIT: Row[] = [
  d('XZ-1109-01', '江汉大学人工智能学院', '方言语音识别模型微调', '训练', 'L20 48G', 8, 6, 3.6, '2026-11-10', 'list'),
  d('XZ-1109-02', DEVELOPERS[1].name, '社区问答模型蒸馏', '训练', 'A10 24G', 12, 7, 2.2, '2026-11-10', 'match', 's2'),
  d(
    'XZ-1108-04',
    '湖北楚韵数字文化有限公司',
    '非遗纹样 3D 渲染',
    '渲染',
    'RTX 4090 24G',
    6,
    5,
    1.8,
    '2026-11-09',
    'lock',
    's3',
  ),
  d('XZ-1108-03', DEVELOPERS[2].name, '安防视频结构化批处理', '推理', 'A10 24G', 10, 6, 2, '2026-11-09', 'run', 's2'),
  d(
    'XZ-1108-01',
    '武汉某三甲医院影像科',
    '肺结节检测模型评测',
    '评测',
    'L20 48G',
    4,
    4,
    3.8,
    '2026-11-08',
    'accept',
    's1',
  ),
  d(
    'XZ-1107-02',
    '江汉大学人工智能学院',
    '学生课程实验（大模型 LoRA）',
    '训练',
    'RTX 4090 24G',
    8,
    5,
    1.6,
    '2026-11-08',
    'settle',
    's4',
  ),
  d(
    'XZ-1107-01',
    DEVELOPERS[3].name,
    '小程序商品图批量生成',
    '推理',
    'RTX 4090 24G',
    4,
    6,
    1.5,
    '2026-11-07',
    'settle',
    's5',
  ),
  d(
    'XZ-1106-03',
    DEVELOPERS[1].name,
    '向量库重建（800 万段）',
    '推理',
    'A10 24G',
    8,
    4,
    2,
    '2026-11-06',
    'settle',
    's2',
  ),
  d(
    'XZ-1106-01',
    '华中地区高校超算联盟',
    '气象降尺度模型训练',
    '训练',
    'L20 48G',
    16,
    7,
    3.4,
    '2026-11-06',
    'settle',
    's1',
  ),
  d(
    'XZ-1105-02',
    '周明（个人开发者）',
    '小说配音 TTS 批量合成',
    '推理',
    'RTX 4090 24G',
    2,
    3,
    1.6,
    '2026-11-05',
    'cancel',
  ),
  d(
    'XZ-1104-01',
    DEVELOPERS[2].name,
    '安防视频结构化批处理',
    '推理',
    'A10 24G',
    10,
    6,
    2,
    '2026-11-04',
    'settle',
    's2',
  ),
  d(
    'XZ-1103-02',
    '湖北楚韵数字文化有限公司',
    '展陈动画渲染',
    '渲染',
    'RTX 4090 24G',
    8,
    5,
    1.7,
    '2026-11-03',
    'settle',
    's3',
  ),
  d(
    'XZ-1110-03',
    '林晓雨（个人开发者）',
    '图像分类小模型训练',
    '训练',
    'RTX 4090 24G',
    2,
    4,
    1.3,
    '2026-11-11',
    'list',
  ),
];

/** 闲时出租撮合：夜里闲着的机房 GPU、小区边缘节点挂出来，撮合给高校、企业的训练 / 推理任务，结算款按协议分给资产方。 */
export default function IdleMarket() {
  const navigate = useNavigate();
  const [rows, patch, add] = useRows(INIT);
  const [open, setOpen] = useState<string | null>(null);
  const [matching, setMatching] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const cur = rows.find((x) => x.id === open);
  const step = (x: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(x.id, { ...change, log: [...x.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const settled = rows.filter((x) => x.status === 'settle');
  const next: Record<string, [string, string, string]> = {
    match: ['lock', '锁定资源', '资源已锁定'],
    lock: ['run', '开始执行', '任务已开始'],
    run: ['accept', '任务完成，等需求方验收', '已通知需求方验收'],
    accept: ['settle', '验收通过并结算', '已结算，资产方分成计入下期分润'],
  };

  return (
    <>
      <ListPage
        title="闲时出租撮合"
        sub="社区推理白天忙、夜里闲：把闲时窗口的显卡挂出来租给高校和企业；结算款资产方得 70%，平台得 30% 撮合服务费"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 代录需求
          </button>
        }
        stages={STAGES}
        stageOf={(x) => x.status}
        flowTitle="撮合流程"
        stats={[
          {
            label: '可出租显卡',
            value: SUPPLY.reduce((s, x) => s + x.cards, 0),
            unit: '张',
            foot: `${SUPPLY.length} 个节点，夜间窗口`,
          },
          {
            label: '本月成交',
            value: settled.length,
            unit: '单',
            foot: `${settled.reduce((s, x) => s + cardHours(x), 0).toLocaleString('zh-CN')} 卡时`,
          },
          {
            label: '本月成交额',
            value: yuan(settled.reduce((s, x) => s + amount(x), 0)),
            foot: `资产方分得 ${yuan(Math.round(settled.reduce((s, x) => s + amount(x), 0) * OWNER_SHARE))}`,
          },
          { label: '待撮合需求', value: rows.filter((x) => x.status === 'list').length, unit: '单' },
        ]}
        before={
          <Card title="供给（闲时窗口）" hint="来自资产方对接里登记的设备" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>节点</th>
                    <th>资产方</th>
                    <th>显卡</th>
                    <th className="r">可租卡数</th>
                    <th>闲时窗口</th>
                    <th className="r">底价（元 / 卡时）</th>
                    <th className="r">今晚已锁定</th>
                  </tr>
                </thead>
                <tbody>
                  {SUPPLY.map((s) => {
                    const locked = rows
                      .filter((x) => x.supply === s.id && ['lock', 'run'].includes(x.status))
                      .reduce((n, x) => n + x.cards, 0);
                    return (
                      <tr key={s.id}>
                        <td className="cell-title">{s.name}</td>
                        <td className="sub">{s.owner}</td>
                        <td>{s.gpu}</td>
                        <td className="r">{s.cards}</td>
                        <td>{s.window}</td>
                        <td className="r">{s.floor}</td>
                        <td className="r">
                          {locked ? <Tag tone="warn">{locked} 张</Tag> : <span className="muted">—</span>}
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
          { value: 'doing', label: '进行中', filter: (x: Row) => !['settle', 'cancel'].includes(x.status) },
          { value: 'cancel', label: '已取消', filter: (x: Row) => x.status === 'cancel' },
        ]}
        search={(x) => `${x.id} ${x.buyer} ${x.task}`}
        searchHint="搜单号、需求方、任务"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '需求',
            render: (x) => (
              <>
                <span className="cell-title">{x.task}</span>
                <span className="cell-sub">
                  {x.buyer} · <span className="mono">{x.id}</span>
                </span>
              </>
            ),
          },
          { title: '类型', render: (x) => x.kind, nowrap: true },
          {
            title: '显卡 × 卡数 × 时长',
            render: (x) => `${x.gpu} × ${x.cards} 卡 × ${x.hours}h × ${NIGHTS[x.kind]} 晚`,
            nowrap: true,
          },
          { title: '出价', render: (x) => `¥${x.price}/卡时`, align: 'r', nowrap: true },
          { title: '金额', render: (x) => <b>{yuan(amount(x))}</b>, align: 'r' },
          { title: '撮合到', render: (x) => <span className="sub">{supplyOf(x.supply)?.name ?? '—'}</span> },
          { title: '日期', render: (x) => x.date.slice(5), nowrap: true },
          { title: '状态', render: (x) => <Status map={STATUS} value={x.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.task}
          width={620}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {['list', 'match', 'lock'].includes(cur.status) && (
                <button className="btn" onClick={() => setCancelling(cur)}>
                  取消订单
                </button>
              )}
              {cur.status === 'settle' && (
                <button className="btn" onClick={() => navigate('/finance/profit')}>
                  看资产方分润
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'list' && (
                <button className="btn primary" onClick={() => setMatching(cur)}>
                  手动撮合
                </button>
              )}
              {next[cur.status] && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: next[cur.status][0] }, next[cur.status][1], next[cur.status][2])}
                >
                  {{ match: '锁定资源', lock: '开始执行', run: '标记完成', accept: '验收通过并结算' }[cur.status]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip
              stages={STAGES}
              current={cur.status === 'cancel' ? 'list' : cur.status}
              failed={cur.status === 'cancel'}
            />
          </Section>
          <Section title="订单">
            <KV
              items={{
                单号: <span className="mono">{cur.id}</span>,
                需求方: cur.buyer,
                任务类型: cur.kind,
                需要: `${cur.gpu} × ${cur.cards} 卡，每晚 ${cur.hours} 小时，共 ${NIGHTS[cur.kind]} 晚（${cardHours(cur)} 卡时）`,
                出价: `¥${cur.price} / 卡时`,
                日期: cur.date,
                撮合到: supplyOf(cur.supply)?.name ?? '还没撮合',
                闲时窗口: supplyOf(cur.supply)?.window ?? '—',
              }}
            />
          </Section>
          <Section title="结算分配">
            <KV
              items={{
                订单金额: <b>{yuan(amount(cur))}</b>,
                资产方: supplyOf(cur.supply)
                  ? `${supplyOf(cur.supply)?.owner} 得 ${yuan(Math.round(amount(cur) * OWNER_SHARE))}`
                  : `撮合后确定，按 ${OWNER_SHARE * 100}% 约 ${yuan(Math.round(amount(cur) * OWNER_SHARE))}`,
                平台撮合服务费: yuan(amount(cur) - Math.round(amount(cur) * OWNER_SHARE)),
                去向: '验收后计入资产方当月分润单',
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {matching && (
        <Match
          row={matching}
          onClose={() => setMatching(null)}
          onOk={(sid) => {
            const s = supplyOf(sid);
            step(
              matching,
              { status: 'match', supply: sid },
              `撮合到「${s?.name}」`,
              '撮合成功，通知双方确认',
              '运营手动撮合',
            );
            setMatching(null);
          }}
        />
      )}
      {cancelling && (
        <Confirm
          title="取消订单"
          text={`取消「${cancelling.task}」，已锁定的资源会释放。`}
          need="取消原因"
          danger
          okText="取消订单"
          onClose={() => setCancelling(null)}
          onOk={async (reason) => {
            step(cancelling, { status: 'cancel' }, '订单取消', '订单已取消，资源已释放', reason);
            return true;
          }}
        />
      )}
      {creating && (
        <NewDemand
          seq={rows.length + 1}
          onClose={() => setCreating(false)}
          onOk={(x) => {
            add(x, '需求已挂单，等待撮合');
            setCreating(false);
          }}
        />
      )}
    </>
  );
}

function Match({ row, onClose, onOk }: { row: Row; onClose: () => void; onOk: (sid: string) => void }) {
  // 显卡型号一致、卡数够、出价不低于底价的才能撮合
  const fit = SUPPLY.filter((s) => s.gpu === row.gpu && s.cards >= row.cards && row.price >= s.floor);
  const [sid, setSid] = useState<string>(fit[0]?.id ?? '');
  return (
    <Modal
      title="手动撮合"
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={!sid} onClick={() => onOk(sid)}>
            撮合
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="sub">
          需要 {row.gpu} × {row.cards} 卡、每晚 {row.hours} 小时 × {NIGHTS[row.kind]} 晚，出价 ¥{row.price}/卡时
        </div>
        {fit.length ? (
          <Field label="选供给" required htmlFor="im-s" help="只列出显卡型号相同、卡数够、底价不高于出价的节点">
            <select id="im-s" className="select" value={sid} onChange={(e) => setSid(e.target.value)}>
              {fit.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.cards} 卡 · {s.window} · 底价 {s.floor}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div className="notice-bar danger">没有合适的供给：显卡型号、卡数或底价对不上，可以和需求方商量改出价。</div>
        )}
      </div>
    </Modal>
  );
}

function NewDemand({ seq, onClose, onOk }: { seq: number; onClose: () => void; onOk: (r: Row) => void }) {
  const [f, setF] = useState({
    buyer: '',
    task: '',
    kind: '训练' as Row['kind'],
    gpu: 'RTX 4090 24G',
    cards: '4',
    hours: '5',
    price: '1.6',
  });
  const ok = f.buyer.trim() && f.task.trim() && Number(f.cards) > 0 && Number(f.hours) > 0 && Number(f.price) > 0;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  return (
    <Modal
      title="代录需求"
      onClose={onClose}
      width={560}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!ok}
            onClick={() =>
              onOk(
                d(
                  `XZ-1110-${String(seq).padStart(2, '0')}`,
                  f.buyer.trim(),
                  f.task.trim(),
                  f.kind,
                  f.gpu,
                  Number(f.cards),
                  Number(f.hours),
                  Number(f.price),
                  '2026-11-10',
                  'list',
                ),
              )
            }
          >
            挂单
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="需求方" required htmlFor="nd-b">
          <input id="nd-b" className="input" value={f.buyer} onChange={set('buyer')} />
        </Field>
        <Field label="任务类型" required htmlFor="nd-k">
          <select id="nd-k" className="select" value={f.kind} onChange={set('kind')}>
            {['训练', '推理', '渲染', '评测'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="任务说明" required full htmlFor="nd-t">
          <input id="nd-t" className="input" value={f.task} onChange={set('task')} />
        </Field>
        <Field label="显卡" required htmlFor="nd-g">
          <select id="nd-g" className="select" value={f.gpu} onChange={set('gpu')}>
            {[...new Set(SUPPLY.map((s) => s.gpu))].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label="卡数" required htmlFor="nd-c">
          <input id="nd-c" className="input" inputMode="numeric" value={f.cards} onChange={set('cards')} />
        </Field>
        <Field label="每晚时长（小时）" required htmlFor="nd-h">
          <input id="nd-h" className="input" inputMode="numeric" value={f.hours} onChange={set('hours')} />
        </Field>
        <Field label="出价（元 / 卡时）" required htmlFor="nd-p">
          <input id="nd-p" className="input" inputMode="decimal" value={f.price} onChange={set('price')} />
        </Field>
      </div>
    </Modal>
  );
}
