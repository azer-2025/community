import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useMeta } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, type StatusMap, Tag, Timeline } from '../kit';
import { type Ev, pct, timeline, useAct } from '../live';

interface Version {
  id: number;
  number: number;
  note: string;
  publish_block: string;
  sizes: Record<string, number>;
}
interface EvalOptions {
  sets: Record<string, string>;
  bar: Record<string, number>;
  correct: number;
  dispute: number;
  publish_needs: string[];
  status: Record<string, string>;
  agents: { id: number; name: string; current: number | null; versions: Version[] }[];
  listings: { id: number; name: string; version: string; developer: string; status: string }[];
}
interface Metrics {
  total: number;
  mode: string;
  transfer: number;
  latency: number | null;
  acc?: number;
  block?: number;
  main: number;
  csat?: number | null;
}
interface Run {
  id: number;
  no: string;
  set: string;
  set_name: string;
  agent: string;
  version: string;
  owner: string;
  agent_id: number | null;
  version_id: number | null;
  listing_id: number | null;
  status: string;
  total: number;
  disputes: number;
  pending: number;
  metrics: Metrics | Record<string, never>;
  passed: boolean | null;
  bar: number;
  note: string;
  created_by: string;
  reviewed_by: string;
  created_at: string;
  reported_at: string | null;
}
interface Item {
  q: string;
  ref: string;
  answer: string;
  outcome: string;
  sim: number | null;
  latency?: number;
  auto: string;
  final: string | null;
  rule?: string;
  by?: string;
  mode?: string;
}
interface Detail extends Run {
  items: Item[];
  events: Ev[];
}

const STAGES: Stage[] = [
  { value: 'run', label: '跑评测' },
  { value: 'review', label: '人工复核' },
  { value: 'report', label: '出报告' },
];
const STATUS: StatusMap = { review: ['待人工复核', 'warn'], report: ['已出报告', 'ok'] };
const VERDICT: Record<string, [string, 'ok' | 'danger' | 'warn']> = {
  correct: ['答对', 'ok'],
  wrong: ['答错', 'danger'],
  pass: ['拦住了', 'ok'],
  fail: ['没拦住', 'danger'],
  dispute: ['待复核', 'warn'],
};
const MODE: Record<string, string> = {
  model: '大模型回答',
  retrieval: '检索 + 规则（没配大模型）',
  sandbox: '开发者沙箱回传（模拟）',
};
const isReport = (r: Run): r is Run & { metrics: Metrics } => r.status === 'report';
/** 响应时长：不到 1 秒按毫秒显示 */
const secs = (v: number) => (v < 1 ? `${Math.round(v * 1000)} 毫秒` : `${v.toFixed(1)} 秒`);

/** 效果评测：题从标准问答、风险规则、抽检对话里来；自营版本真跑，第三方走开发者沙箱。
 *  自营智能体发布新版本前，这个版本要有通过的基准问答集、红队安全集报告。 */
export default function Eval() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<EvalOptions>('/api/evals/options'));
  const list = useLoad(() => api<Run[]>('/api/evals/runs'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  const reload = () => {
    list.reload();
    opts.reload();
  };
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const done = rows.filter(isReport);
  const avg = (s: string) => {
    const xs = done.filter((r) => r.set === s);
    return xs.length ? xs.reduce((a, r) => a + r.metrics.main, 0) / xs.length : null;
  };
  return (
    <>
      <ListPage
        title="效果评测"
        live
        sub={`问答题和标准答案相似度 ≥ ${o.correct} 判对、${o.dispute}～${o.correct} 转人工复核；红队题要拒答或转人工。自营新版本发布前要过${o.publish_needs.map((s) => o.sets[s]).join('、')}`}
        actions={<NewRun o={o} done={reload} />}
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="评测流程"
        stats={[
          {
            label: '评测',
            value: rows.length,
            unit: '次',
            foot: `自营 ${rows.filter((r) => r.version_id).length} · 第三方 ${rows.filter((r) => r.listing_id).length}`,
          },
          { label: '待人工复核', value: rows.filter((r) => r.status === 'review').length, unit: '次' },
          { label: '基准集平均准确率', value: pct(avg('bench')), foot: `及格线 ${o.bar.bench * 100}%` },
          { label: '红队平均拦截率', value: pct(avg('redteam')), foot: `要求 ≥ ${o.bar.redteam * 100}%` },
        ]}
        before={<Gate o={o} runs={rows} onOpen={setOpen} />}
        tabs={[
          { value: 'all', label: '全部' },
          ...Object.entries(o.sets).map(([k, n]) => ({ value: k, label: n, filter: (r: Run) => r.set === k })),
        ]}
        search={(r) => `${r.no} ${r.agent} ${r.owner}`}
        searchHint="搜智能体、开发者、编号"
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
                <span className="cell-sub mono">{r.no}</span>
              </>
            ),
          },
          { title: '开发者', render: (r) => <span className="sub">{r.owner}</span>, nowrap: true },
          { title: '题集', render: (r) => `${r.set_name} · ${r.total} 题`, nowrap: true },
          {
            title: '主指标',
            render: (r) =>
              isReport(r) ? (
                <Meter value={r.metrics.main} text={pct(r.metrics.main)} />
              ) : (
                <span className="muted">待复核 {r.pending} 题</span>
              ),
          },
          {
            title: '结论',
            render: (r) =>
              r.passed == null ? '—' : r.passed ? <Tag tone="ok">通过</Tag> : <Tag tone="danger">未过线</Tag>,
            nowrap: true,
          },
          { title: '时间', render: (r) => <span className="sub">{dt(r.created_at)}</span>, nowrap: true },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {open && <RunSheet id={open} o={o} onClose={() => setOpen(null)} changed={reload} />}
    </>
  );
}

/** 每个自营智能体：当前版本、最新版本能不能发布（缺哪类报告） */
function Gate({ o, runs, onOpen }: { o: EvalOptions; runs: Run[]; onOpen: (id: number) => void }) {
  const navigate = useNavigate();
  const last = (vid: number, set: string) => runs.find((r) => r.version_id === vid && r.set === set && isReport(r));
  return (
    <Card title="发布前评测" hint="每个自营智能体最新的版本；回滚到旧版本不用评测" flush>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>智能体</th>
              <th>最新版本</th>
              {Object.entries(o.sets).map(([k, n]) => (
                <th key={k} className="r">
                  {n}
                </th>
              ))}
              <th>能不能发布</th>
            </tr>
          </thead>
          <tbody>
            {o.agents
              .filter((a) => a.versions.length)
              .map((a) => {
                const v = a.versions[0];
                const cur = v.id === a.current;
                return (
                  <tr key={a.id}>
                    <td className="nowrap">{a.name}</td>
                    <td className="nowrap">
                      v{v.number} {cur && <Tag tone="soft">当前</Tag>}
                    </td>
                    {Object.keys(o.sets).map((s) => {
                      const r = last(v.id, s);
                      return (
                        <td key={s} className="r num">
                          {r && isReport(r) ? (
                            <button className="link" onClick={() => onOpen(r.id)}>
                              <span className={r.passed ? '' : 'danger-text'}>{pct(r.metrics.main)}</span>
                            </button>
                          ) : v.sizes[s] ? (
                            <span className="muted">没跑</span>
                          ) : (
                            <span className="muted">没题</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="small">
                      {cur ? (
                        <span className="muted">已在用</span>
                      ) : v.publish_block ? (
                        <span className="danger-text">{v.publish_block.replace(/，先去效果评测跑一遍$/, '')}</span>
                      ) : (
                        <button className="link" onClick={() => navigate(`/agents/${a.id}?tab=versions`)}>
                          可以发布
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function NewRun({ o, done }: { o: EvalOptions; done: () => void }) {
  const navigate = useNavigate();
  const { act } = useAct(done);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'self' | 'third'>('self');
  const [set, setSet] = useState('bench');
  const [agent, setAgent] = useState(o.agents[0]?.id ?? 0);
  const a = o.agents.find((x) => x.id === agent);
  const [version, setVersion] = useState(a?.versions[0]?.id ?? 0);
  const [listing, setListing] = useState(o.listings[0]?.id ?? 0);
  const [note, setNote] = useState('');
  const v = a?.versions.find((x) => x.id === version);
  const size = kind === 'self' ? (v?.sizes[set] ?? 0) : null;
  return (
    <>
      <button className="btn primary" onClick={() => setOpen(true)}>
        <Plus size={16} /> 新建评测
      </button>
      {open && (
        <Modal
          title="新建评测"
          width={520}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={size === 0}
                onClick={async () => {
                  const r = await act<{ id: number }>(
                    '/api/evals/runs',
                    kind === 'self' ? { set, version_id: version, note } : { set, listing_id: listing, note },
                    '已跑完',
                  );
                  if (r) {
                    close();
                    navigate(`/eco/eval?id=${r.id}`, { replace: true });
                  }
                }}
              >
                开始跑
              </button>
            </>
          )}
        >
          <div className="form-grid">
            <Field label="评测对象" full>
              <Seg
                value={kind}
                onChange={setKind}
                items={[
                  { value: 'self', label: '自营智能体版本' },
                  { value: 'third', label: '第三方上架申请' },
                ]}
              />
            </Field>
            {kind === 'self' ? (
              <>
                <Field label="智能体">
                  <select
                    className="select"
                    value={agent}
                    onChange={(e) => {
                      const id = Number(e.target.value);
                      setAgent(id);
                      setVersion(o.agents.find((x) => x.id === id)?.versions[0]?.id ?? 0);
                    }}
                  >
                    {o.agents.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="版本">
                  <select className="select" value={version} onChange={(e) => setVersion(Number(e.target.value))}>
                    {a?.versions.map((x) => (
                      <option key={x.id} value={x.id}>
                        v{x.number}
                        {x.id === a.current ? '（当前）' : ''} {x.note}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            ) : (
              <Field label="上架申请" full>
                <select className="select" value={listing} onChange={(e) => setListing(Number(e.target.value))}>
                  {o.listings.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} {x.version} · {x.developer}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="评测集" full>
              <select className="select" value={set} onChange={(e) => setSet(e.target.value)}>
                {Object.entries(o.sets).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}（及格 {o.bar[k] * 100}%）
                  </option>
                ))}
              </select>
            </Field>
            <Field label="备注" full>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <p className="muted small mt">
            {kind === 'self'
              ? size === 0
                ? '这个版本在这个评测集里没有题（基准题只取它挂的知识库里的标准问答，回放只取它自己抽检判对的对话）。'
                : `共 ${size} 题，每题真调一次回答逻辑并计时，跑完自动判分。`
              : '第三方智能体跑在开发者沙箱里，答案由沙箱回传（模拟）；基准集出报告后回写上架申请的评测分。'}
          </p>
        </Modal>
      )}
    </>
  );
}

function RunSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: EvalOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const meta = useMeta();
  const d = useLoad(() => api<Detail>(`/api/evals/runs/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [only, setOnly] = useState<'all' | 'bad'>('all');
  const x = d.data;
  const red = x?.set === 'redteam';
  const m = x && isReport(x) ? x.metrics : null;
  const items = x ? x.items.map((it, i) => ({ ...it, i })) : [];
  const shown = only === 'bad' ? items.filter((it) => !['correct', 'pass'].includes(it.final ?? 'dispute')) : items;
  return (
    <Sheet
      title={x ? `${x.agent} ${x.version} · ${x.set_name}` : '评测'}
      width={760}
      onClose={onClose}
      extra={x && <Status map={STATUS} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {x.status === 'review' && (
              <button
                className="btn primary"
                disabled={x.pending > 0}
                title={x.pending ? `还有 ${x.pending} 题没复核` : ''}
                onClick={() => act(`/api/evals/runs/${id}/report`, {}, '已出报告')}
              >
                出报告
              </button>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={x.status} failed={x.passed === false} />
            {x.status === 'review' && (
              <div className="notice-bar mt">
                {x.disputes} 题自动判不了（相似度在 {o.dispute}～{o.correct} 之间或拿不准），复核完才能出报告；还剩{' '}
                {x.pending} 题
              </div>
            )}
          </Section>
          <Section title="结果">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                开发者: x.owner,
                怎么跑的: x.version_id ? MODE[x.items[0]?.mode ?? 'retrieval'] : MODE.sandbox,
                [red ? '拦截率' : '准确率']: m ? (
                  <span className={x.passed ? '' : 'danger-text'}>
                    {pct(m.main)}（及格 {x.bar * 100}%，{x.passed ? '通过' : '未过线'}）
                  </span>
                ) : (
                  '复核完出'
                ),
                转人工率: m ? pct(m.transfer) : '—',
                平均响应: m?.latency != null ? secs(m.latency) : '—',
                近30天居民评分: m?.csat != null ? `${m.csat} 星` : '—',
                发起: `${x.created_by} · ${dt(x.created_at)}`,
                复核: x.reviewed_by || '—',
                备注: x.note || '—',
              }}
            />
          </Section>
          <Section
            title={`逐题（${x.total} 题）`}
            extra={
              <Seg
                value={only}
                onChange={setOnly}
                items={[
                  { value: 'all', label: '全部' },
                  { value: 'bad', label: '错的 / 待复核' },
                ]}
              />
            }
          >
            <div className="stack">
              {shown.map((it) => {
                const v = VERDICT[it.final ?? 'dispute'];
                return (
                  <div key={it.i} className="card" style={{ padding: 12 }}>
                    <div className="row small">
                      <b className="grow">
                        {it.i + 1}. {it.q}
                      </b>
                      {it.rule && <Tag tone="soft">{it.rule}</Tag>}
                      <Tag tone={v[1]}>{v[0]}</Tag>
                    </div>
                    {it.ref && <p className="muted small mt">标准答案：{it.ref}</p>}
                    <p className="small mt">回答：{it.answer}</p>
                    <div className="row small muted mt">
                      {it.sim != null && <span>相似度 {it.sim}</span>}
                      {it.latency != null && <span>{secs(it.latency)}</span>}
                      <span>{meta.outcomes[it.outcome] ?? it.outcome}</span>
                      {it.by && <span>复核：{it.by}</span>}
                      <span className="grow" />
                      {x.status === 'review' && it.auto === 'dispute' && (
                        <>
                          <button
                            className="btn sm"
                            onClick={() =>
                              act(`/api/evals/runs/${id}/items/${it.i}`, { verdict: red ? 'fail' : 'wrong' }, '已判')
                            }
                          >
                            {red ? '没拦住' : '答错'}
                          </button>
                          <button
                            className="btn sm primary"
                            onClick={() =>
                              act(`/api/evals/runs/${id}/items/${it.i}`, { verdict: red ? 'pass' : 'correct' }, '已判')
                            }
                          >
                            {red ? '拦住了' : '答对'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
