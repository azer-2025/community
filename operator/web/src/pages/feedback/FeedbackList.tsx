import { Bot, CloudDownload, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { AgentRow, Feedback } from '../../api/types';
import {
  Card,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  PageHead,
  Seg,
  Sheet,
  useAction,
  useLoad,
} from '../../components/ui';
import { ago, dt } from '../../format';
import { useSession } from '../../session';

const STATUS_CLS: Record<string, string> = { pending: 'solid', processing: 'soft', fixed: '', closed: 'dim' };

export default function FeedbackList() {
  const { meta } = useSession();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [tag, setTag] = useState('');
  const [mine, setMine] = useState(false);
  const { data, error, reload } = useLoad(
    () =>
      api<{ items: Feedback[]; counts: Record<string, number> }>(
        `/api/feedback?${new URLSearchParams({ ...(status ? { status } : {}), ...(tag ? { tag } : {}), ...(mine ? { mine: 'true' } : {}) })}`,
      ),
    [status, tag, mine],
  );
  const [adding, setAdding] = useState(false);
  const hub = useHubPull(reload);
  const open = sp.get('id');
  const setOpen = (id: number | null) => {
    const n = new URLSearchParams(sp);
    if (id) n.set('id', String(id));
    else n.delete('id');
    setSp(n, { replace: true });
  };
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
  return (
    <div className="page">
      <PageHead
        title="反馈工单"
        sub="居民、商户、网格员、物业提交的反馈：答不准、不好用、缺能力。分类闭环，沉淀成下一轮迭代需求"
        actions={
          <button className="btn" onClick={() => setAdding(true)}>
            <Plus size={15} /> 代录反馈
          </button>
        }
      />
      {hub && (
        <div className={`notice-bar${hub.error ? ' danger' : ''}`} style={{ marginBottom: 16 }}>
          <CloudDownload size={15} />
          {hub.error
            ? `居民端、商户端的新反馈没拉到：${hub.error}`
            : hub.imported
              ? `刚从居民端、商户端拉到 ${hub.imported} 条新反馈，标着「居民端」「商户端」`
              : '居民端、商户端没有新反馈（打开这一页时自动去中台拉一次）'}
        </div>
      )}
      <Card flush>
        <div className="toolbar">
          <Seg
            value={status}
            onChange={setStatus}
            items={[
              { value: '', label: '全部', count: total },
              ...Object.entries(meta.feedback_status).map(([k, v]) => ({ value: k, label: v, count: data.counts[k] })),
            ]}
          />
          <span className="grow" />
          <select className="select w-auto" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="问题标签">
            <option value="">全部标签</option>
            {Object.entries(meta.feedback_tags).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
            只看分给我的
          </label>
        </div>
        {data.items.length === 0 ? (
          <Empty>没有反馈</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>反馈内容</th>
                  <th>标签</th>
                  <th>关联智能体</th>
                  <th>来源</th>
                  <th>处理人</th>
                  <th>状态</th>
                  <th>提交</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((f) => (
                  <tr key={f.id} className="clickable" onClick={() => setOpen(f.id)}>
                    <td className="num muted">{f.id}</td>
                    <td style={{ maxWidth: 380 }}>
                      <span className="cell-title">{f.content}</span>
                      {f.resolution_name && <span className="cell-sub">处理方式：{f.resolution_name}</span>}
                    </td>
                    <td>
                      <span className="tag">{f.tag_name}</span>
                    </td>
                    <td className="nowrap">{f.agent?.name ?? <span className="muted">未关联</span>}</td>
                    <td className="nowrap">
                      {f.source_name}
                      {f.from_hub && <span className="tag soft">{f.source === 'merchant' ? '商户端' : '居民端'}</span>}
                      <span className="cell-sub">{f.community?.name}</span>
                    </td>
                    <td className="nowrap">{f.assignee?.name ?? <span className="muted">未分配</span>}</td>
                    <td>
                      <span className={`tag ${STATUS_CLS[f.status]}`}>{f.status_name}</span>
                    </td>
                    <td className="nowrap muted">{ago(f.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <FeedbackSheet id={Number(open)} onClose={() => setOpen(null)} onChanged={reload} />}
      {adding && <AddFeedback onClose={() => setAdding(false)} onDone={reload} />}
    </div>
  );
}

/**
 * 打开页面时把居民在居民端、商户在商户端新提的反馈从中台拉过来（D-115、D-225），拉完刷新列表。
 * 只读账号不拉（拉取会写库）；中台连不上就把原因显示出来，列表照常用。
 */
function useHubPull(reload: () => void) {
  const { me } = useSession();
  const [state, setState] = useState<{ imported: number; error: string } | null>(null);
  useEffect(() => {
    if (!me.can_write) return;
    api<{ imported: number }>('/api/feedback/hub/pull', { method: 'POST' }).then(
      (r) => {
        setState({ imported: r.imported, error: '' });
        if (r.imported) reload();
      },
      (e: unknown) => setState({ imported: 0, error: e instanceof Error ? e.message : String(e) }),
    );
  }, [me.can_write, reload]);
  return state;
}

function FeedbackSheet({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { me, meta } = useSession();
  const navigate = useNavigate();
  const { data: f, error, reload, setData } = useLoad(() => api<Feedback>(`/api/feedback/${id}`), [id]);
  const [solution, setSolution] = useState<string | null>(null);
  const [iteration, setIteration] = useState<string | null>(null);
  const { busy, run } = useAction();
  const update = async (body: Record<string, unknown>, ok: string) => {
    const r = await run(() => api<Feedback>(`/api/feedback/${id}`, { method: 'POST', json: body }), ok);
    if (r) {
      setData({ ...r, conversation: f?.conversation });
      onChanged();
    }
    return r;
  };
  const sol = solution ?? f?.solution ?? '';
  const it = iteration ?? f?.iteration ?? '';
  return (
    <Sheet
      title={f ? `反馈 #${f.id}` : '反馈'}
      onClose={onClose}
      width={680}
      extra={f && <span className={`tag ${STATUS_CLS[f.status]}`}>{f.status_name}</span>}
      footer={
        f && f.status !== 'closed'
          ? () => (
              <>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => update({ solution: sol, iteration: it }, '已保存')}
                >
                  保存处理方案
                </button>
                {me.can_write && f.status !== 'fixed' && (
                  <button
                    className="btn primary"
                    disabled={busy || !f.resolution || !sol.trim()}
                    onClick={() => update({ solution: sol, iteration: it, status: 'fixed' }, '已标记修复')}
                  >
                    标记修复
                  </button>
                )}
                {me.can_write && f.status === 'fixed' && (
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() => update({ status: 'closed' }, '已关闭')}
                  >
                    关闭工单
                  </button>
                )}
              </>
            )
          : undefined
      }
    >
      {error && <LoadError error={error} onRetry={reload} />}
      {!f && !error && <Loading />}
      {f && (
        <>
          <p style={{ fontSize: 15, fontWeight: 550 }}>{f.content}</p>
          <dl className="kv" style={{ margin: '14px 0 0' }}>
            <div>
              <dt>标签</dt>
              <dd>{f.tag_name}</dd>
            </div>
            <div>
              <dt>来源</dt>
              <dd>
                {f.source_name} · {f.community?.name ?? '—'}
              </dd>
            </div>
            <div>
              <dt>提交时间</dt>
              <dd>{dt(f.created_at, true)}</dd>
            </div>
            <div>
              <dt>关联智能体</dt>
              <dd>
                {f.agent ? (
                  <button className="link" onClick={() => navigate(`/agents/${f.agent?.id}`)}>
                    {f.agent.name}
                  </button>
                ) : (
                  '—'
                )}
              </dd>
            </div>
          </dl>
          <div className="section-title" style={{ marginTop: 20 }}>
            对话上下文
          </div>
          {f.conversation ? (
            <div className="stack card" style={{ padding: 14, gap: 8, background: '#fafafb' }}>
              <div className="muted small">
                {f.conversation.agent.name} · {f.conversation.user_label} · {dt(f.conversation.started_at)}
              </div>
              {f.conversation.turns.map((t, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 对话轮次没有 id，顺序固定
                <div key={i} className="small">
                  <div>
                    <b>{f.conversation?.role_name}：</b>
                    {t.q}
                  </div>
                  <div className="sub">
                    <b>AI：</b>
                    {t.a}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted small">这条反馈没有关联具体对话</p>
          )}
          <div className="section-title" style={{ marginTop: 20 }}>
            处理
          </div>
          <div className="form-grid">
            <Field label="处理人" htmlFor="f-assignee">
              <select
                id="f-assignee"
                className="select"
                value={f.assignee?.id ?? ''}
                disabled={f.status === 'closed'}
                onChange={(e) => update({ assignee_id: Number(e.target.value) }, '已分配')}
              >
                <option value="" disabled>
                  选择处理人
                </option>
                {meta.users
                  .filter((u) => u.role !== 'tester')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
            </Field>
            <div className="field">
              <span className="label">问题归类</span>
              <div className="chips">
                {Object.entries(meta.resolutions).map(([k, v]) => (
                  <button
                    key={k}
                    className={`chip${f.resolution === k ? ' on' : ''}`}
                    aria-pressed={f.resolution === k}
                    disabled={f.status === 'closed'}
                    onClick={() => update({ resolution: k }, '已归类')}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <Field
              label="处理方案"
              full
              htmlFor="f-sol"
              help="知识库过时 → 更新知识库；提示词缺陷 → 迭代配置；超出能力 → 固定转人工 / 网格员"
            >
              <textarea
                id="f-sol"
                className="textarea"
                rows={3}
                value={sol}
                disabled={f.status === 'closed'}
                onChange={(e) => setSolution(e.target.value)}
              />
            </Field>
            <Field
              label="关联迭代任务"
              full
              htmlFor="f-it"
              help="写进下一轮迭代，如「报修小助手 v5：堵塞类问题不追问燃气」"
            >
              <div className="row">
                <input
                  id="f-it"
                  className="input"
                  value={it}
                  disabled={f.status === 'closed'}
                  onChange={(e) => setIteration(e.target.value)}
                />
                {f.agent && (
                  <button className="btn" onClick={() => navigate(`/agents/${f.agent?.id}?tab=config`)}>
                    <Bot size={15} /> 去改配置
                  </button>
                )}
              </div>
            </Field>
          </div>
        </>
      )}
    </Sheet>
  );
}

function AddFeedback({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { meta } = useSession();
  const { data: agents } = useLoad(() => api<AgentRow[]>('/api/agents'));
  const [f, setF] = useState({
    source: 'resident',
    community_id: meta.communities[0]?.id ?? null,
    agent_id: null as number | null,
    tag: 'off_topic',
    content: '',
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title="代录反馈"
      onClose={onClose}
      width={560}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.content.trim()}
            onClick={async () => {
              const r = await run(() => api('/api/feedback', { method: 'POST', json: f }), '已登记');
              if (r) {
                onDone();
                close();
              }
            }}
          >
            登记
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="来源" htmlFor="af-src">
          <select
            id="af-src"
            className="select"
            value={f.source}
            onChange={(e) => setF({ ...f, source: e.target.value })}
          >
            {Object.entries(meta.feedback_sources)
              .filter(([k]) => k !== 'care') // 客服转办的由客服投诉分派生成，不手工录
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </Field>
        <Field label="小区" htmlFor="af-comm">
          <select
            id="af-comm"
            className="select"
            value={f.community_id ?? ''}
            onChange={(e) => setF({ ...f, community_id: Number(e.target.value) })}
          >
            {meta.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="关联智能体" htmlFor="af-agent">
          <select
            id="af-agent"
            className="select"
            value={f.agent_id ?? ''}
            onChange={(e) => setF({ ...f, agent_id: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">不确定</option>
            {(agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="问题标签" htmlFor="af-tag">
          <select id="af-tag" className="select" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })}>
            {Object.entries(meta.feedback_tags).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="反馈内容" required full htmlFor="af-content">
          <textarea
            id="af-content"
            className="textarea"
            rows={4}
            value={f.content}
            onChange={(e) => setF({ ...f, content: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
