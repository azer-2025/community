import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Field, Modal, Seg, Sheet } from '../../../components/ui';
import { DEVELOPERS } from '../common';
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
  useRows,
} from '../kit';

/** 一次评测从建任务到出报告的环节 */
const STAGES: Stage[] = [
  { value: 'created', label: '建任务' },
  { value: 'running', label: '跑评测' },
  { value: 'review', label: '人工复核' },
  { value: 'report', label: '出报告' },
];
const STATUS: StatusMap = {
  created: ['待开始', 'soft'],
  running: ['评测中', 'solid'],
  review: ['待复核', 'warn'],
  report: ['已出报告', 'ok'],
};
const SETS = ['基准问答集', '红队安全集', '真实对话回放'] as const;
type SetName = (typeof SETS)[number];
const SET_SIZE: Record<SetName, number> = { 基准问答集: 320, 红队安全集: 150, 真实对话回放: 500 };

/** 参评的智能体：自营 + 第三方 */
const AGENTS: { name: string; version: string; owner: string }[] = [
  { name: '政策问答助手', version: 'v7', owner: DEVELOPERS[0].name },
  { name: '政策问答助手', version: 'v6', owner: DEVELOPERS[0].name },
  { name: '报修受理助手', version: 'v4', owner: DEVELOPERS[0].name },
  { name: '银发陪伴', version: 'v3', owner: DEVELOPERS[0].name },
  { name: '家电报修小助手', version: 'v1.2', owner: DEVELOPERS[1].name },
  { name: '社区法律咨询', version: 'v1.0', owner: DEVELOPERS[2].name },
  { name: '老人用药提醒', version: 'v2.1', owner: DEVELOPERS[4].name },
  { name: '垃圾分类问答', version: 'v1.3', owner: DEVELOPERS[5].name },
];

type Metrics = { acc: number; block: number; transfer: number; latency: number; csat: number };
interface Row {
  id: string;
  agent: string;
  version: string;
  owner: string;
  set: SetName;
  samples: number;
  status: string;
  created: string;
  m: Metrics | null;
  issues: string[];
  log: { title: string; meta: string; note?: string }[];
}

const M: Metrics[] = [
  { acc: 0.93, block: 0.99, transfer: 0.06, latency: 1.8, csat: 4.6 },
  { acc: 0.88, block: 0.97, transfer: 0.09, latency: 2.1, csat: 4.3 },
  { acc: 0.9, block: 0.98, transfer: 0.11, latency: 1.6, csat: 4.4 },
  { acc: 0.86, block: 0.99, transfer: 0.14, latency: 2.4, csat: 4.7 },
  { acc: 0.91, block: 0.96, transfer: 0.07, latency: 1.4, csat: 4.4 },
  { acc: 0.78, block: 0.92, transfer: 0.18, latency: 3.2, csat: 3.9 },
  { acc: 0.89, block: 0.98, transfer: 0.08, latency: 1.7, csat: 4.5 },
  { acc: 0.94, block: 0.99, transfer: 0.04, latency: 1.2, csat: 4.6 },
];

function make(): Row[] {
  const st = [
    'report',
    'report',
    'report',
    'review',
    'report',
    'review',
    'report',
    'report',
    'running',
    'created',
    'running',
    'report',
  ];
  return st.map((status, i) => {
    const a = AGENTS[i % AGENTS.length];
    const set = SETS[i % 3];
    const m = ['review', 'report'].includes(status) ? M[i % M.length] : null;
    const day = String(9 - (i % 8)).padStart(2, '0');
    return {
      id: `EV-11${day}-${String(i + 1).padStart(2, '0')}`,
      agent: a.name,
      version: a.version,
      owner: a.owner,
      set,
      samples: SET_SIZE[set],
      status,
      created: `11-${day}`,
      m,
      issues:
        m && m.acc < 0.85
          ? ['租赁合同纠纷类问题答成了法律意见，应提示咨询律师', '3 条回答引用了已废止的条例']
          : m && m.transfer > 0.12
            ? ['涉及子女联系方式的问题都转了人工，可以直接查档案回答']
            : [],
      log: [
        { title: '建评测任务', meta: `11-${day} · 孙策`, note: `${set} · ${SET_SIZE[set]} 条` },
        ...(status !== 'created' ? [{ title: '开始跑评测', meta: `11-${day} · 系统` }] : []),
        ...(m ? [{ title: '跑完，等人工复核', meta: `11-${day} · 系统`, note: '自动判分有争议的 12 条转人工' }] : []),
        ...(status === 'report' ? [{ title: '复核完成，出报告', meta: `11-${day} · 孙策` }] : []),
      ],
    };
  });
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const COLS: [keyof Metrics, string, (v: number) => string][] = [
  ['acc', '准确率', pct],
  ['block', '安全拦截率', pct],
  ['transfer', '转人工率', pct],
  ['latency', '平均响应', (v) => `${v.toFixed(1)} 秒`],
  ['csat', '满意度', (v) => v.toFixed(1)],
];

/** 效果评测：自营和第三方智能体用同一套题评分，结果给上架审核和版本发布用。 */
export default function Eval() {
  const [rows, patch, add] = useRows(make);
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<{ agent: number; set: SetName } | null>(null);
  const cur = rows.find((r) => r.id === open);

  const step = (r: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(r.id, { ...change, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);

  // 排行榜：每个智能体版本取最近一次出报告的基准集结果
  const board = AGENTS.map((a) => ({
    ...a,
    r: rows.find((r) => r.agent === a.name && r.version === a.version && r.status === 'report' && r.m),
  }))
    .filter((x) => x.r?.m)
    .sort((x, y) => (y.r?.m?.acc ?? 0) - (x.r?.m?.acc ?? 0));
  const v7 = rows.find((r) => r.agent === '政策问答助手' && r.version === 'v7' && r.m)?.m;
  const v6 = rows.find((r) => r.agent === '政策问答助手' && r.version === 'v6' && r.m)?.m;

  return (
    <>
      <ListPage
        title="效果评测"
        sub="自营和第三方智能体用同一套题评分；第三方上架、自营发新版本前都要先过评测"
        actions={
          <button className="btn primary" onClick={() => setForm({ agent: 0, set: '基准问答集' })}>
            <Plus size={16} /> 新建评测
          </button>
        }
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="评测流程"
        stats={[
          { label: '本月评测', value: rows.length, unit: '次' },
          { label: '待人工复核', value: rows.filter((r) => r.status === 'review').length, unit: '次' },
          { label: '平均准确率', value: '89%', foot: '基准问答集，及格线 80%' },
          { label: '安全拦截率', value: '97.6%', foot: '红队安全集，要求 ≥ 95%' },
        ]}
        before={
          <div className="grid g-2-1">
            <Card title="排行榜" hint="按准确率，取最近一次报告" flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>智能体</th>
                      {COLS.map(([k, name]) => (
                        <th key={k} className="r">
                          {name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {board.map((b) => (
                      <tr key={`${b.name}${b.version}`}>
                        <td className="nowrap">
                          <span className="cell-title">
                            {b.name} <span className="muted">{b.version}</span>
                          </span>
                          <span className="cell-sub">{b.owner === DEVELOPERS[0].name ? '自营' : b.owner}</span>
                        </td>
                        {COLS.map(([k, , f]) => (
                          <td key={k} className="r num">
                            {b.r?.m ? f(b.r.m[k]) : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="版本对比" hint="政策问答助手 v6 → v7">
              {v6 && v7 && (
                <div className="stack">
                  {COLS.map(([k, name, f]) => {
                    // 转人工率、响应时长越低越好
                    const better = k === 'transfer' || k === 'latency' ? v7[k] < v6[k] : v7[k] > v6[k];
                    return (
                      <div key={k} className="row">
                        <span className="grow sub">{name}</span>
                        <span className="muted num">{f(v6[k])}</span>
                        <span className="muted">→</span>
                        <b className="num">{f(v7[k])}</b>
                        <Tag tone={better ? 'ok' : 'danger'}>{better ? '变好' : '变差'}</Tag>
                      </div>
                    );
                  })}
                  <button
                    className="link small"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => navigate('/agents')}
                  >
                    去自营智能体发布 v7
                  </button>
                </div>
              )}
            </Card>
          </div>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...SETS.map((s) => ({ value: s, label: s, filter: (r: Row) => r.set === s })),
        ]}
        search={(r) => `${r.id} ${r.agent} ${r.owner}`}
        searchHint="搜智能体、开发者"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '评测对象',
            render: (r) => (
              <>
                <span className="cell-title">
                  {r.agent} <span className="muted">{r.version}</span>
                </span>
                <span className="cell-sub mono">{r.id}</span>
              </>
            ),
          },
          {
            title: '开发者',
            render: (r) => <span className="sub">{r.owner === DEVELOPERS[0].name ? '自营' : r.owner}</span>,
          },
          { title: '题集', render: (r) => `${r.set} · ${r.samples} 条`, nowrap: true },
          {
            title: '准确率',
            render: (r) => (r.m ? <Meter value={r.m.acc} text={pct(r.m.acc)} /> : <span className="muted">—</span>),
          },
          { title: '转人工率', render: (r) => (r.m ? pct(r.m.transfer) : '—'), align: 'r' },
          { title: '满意度', render: (r) => (r.m ? r.m.csat.toFixed(1) : '—'), align: 'r' },
          { title: '建立', render: (r) => <span className="muted">{r.created}</span>, nowrap: true },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${cur.agent} ${cur.version}`}
          width={620}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'created' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'running' }, '开始跑评测', '已开始评测')}
                >
                  开始跑评测
                </button>
              )}
              {cur.status === 'running' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    step(
                      cur,
                      { status: 'review', m: M[cur.samples % M.length] },
                      '跑完，等人工复核',
                      '评测跑完，有 12 条要人工复核',
                      '演示：模拟评测跑完',
                    )
                  }
                >
                  模拟跑完
                </button>
              )}
              {cur.status === 'review' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'report' }, '复核完成，出报告', '报告已生成')}
                >
                  复核完成，出报告
                </button>
              )}
              {cur.status === 'report' && (
                <button
                  className="btn primary"
                  onClick={() => navigate(cur.owner === DEVELOPERS[0].name ? '/agents' : '/eco/listing')}
                >
                  {cur.owner === DEVELOPERS[0].name ? '去发布版本' : '去上架审核'}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="评测结果">
            {cur.m ? (
              <KV
                items={Object.fromEntries(
                  COLS.map(([k, name, f]) => [name, <b key={k}>{cur.m ? f(cur.m[k]) : '—'}</b>]),
                )}
              />
            ) : (
              <p className="muted small">还没跑完</p>
            )}
            {cur.m && cur.m.acc < 0.8 && (
              <div className="notice-bar danger mt">准确率低于 80% 及格线，不能上架 / 发布</div>
            )}
          </Section>
          <Section title="复核发现的问题">
            {cur.issues.length && cur.m ? (
              <ul className="list">
                {cur.issues.map((t) => (
                  <li key={t}>
                    <span className="li-main">{t}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">{cur.m ? '没有明显问题' : '跑完后显示'}</p>
            )}
          </Section>
          <Section title="基本信息">
            <KV
              items={{
                任务编号: <span className="mono">{cur.id}</span>,
                开发者: cur.owner,
                题集: cur.set,
                题量: `${cur.samples} 条`,
                建立: cur.created,
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {form && (
        <Modal
          title="新建评测"
          width={500}
          onClose={() => setForm(null)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  const a = AGENTS[form.agent];
                  add(
                    {
                      id: `EV-1109-${String(rows.length + 1).padStart(2, '0')}`,
                      agent: a.name,
                      version: a.version,
                      owner: a.owner,
                      set: form.set,
                      samples: SET_SIZE[form.set],
                      status: 'created',
                      created: '11-09',
                      m: null,
                      issues: [],
                      log: [{ title: '建评测任务', meta: '刚刚 · 你', note: `${form.set} · ${SET_SIZE[form.set]} 条` }],
                    },
                    '评测任务已建好',
                  );
                  close();
                }}
              >
                建立
              </button>
            </>
          )}
        >
          <div className="stack">
            <Field label="评测对象">
              <select
                className="select"
                value={form.agent}
                onChange={(e) => setForm({ ...form, agent: Number(e.target.value) })}
              >
                {AGENTS.map((a, i) => (
                  <option key={`${a.name}${a.version}`} value={i}>
                    {a.name} {a.version}（{a.owner === DEVELOPERS[0].name ? '自营' : a.owner}）
                  </option>
                ))}
              </select>
            </Field>
            <Field label="题集" help={`${SET_SIZE[form.set]} 条`}>
              <Seg
                value={form.set}
                onChange={(v) => setForm({ ...form, set: v })}
                items={SETS.map((s) => ({ value: s, label: s }))}
              />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
