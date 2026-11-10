import { Shuffle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { Conversation } from '../../api/types';
import {
  Card,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  MultiChips,
  PageHead,
  press,
  Seg,
  useAction,
  useLoad,
} from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';

interface Res {
  items: Conversation[];
  counts: Record<string, number>;
}

/** 对话抽检池：左边列表，右边看对话、标结论；复核完自动跳到下一条。 */
export default function Reviews() {
  const { me, meta } = useSession();
  const [state, setState] = useState('pending');
  const [agent, setAgent] = useState('');
  const { data, error, reload } = useLoad(
    () =>
      api<Res>(
        `/api/risk/reviews?${new URLSearchParams({ state: state.startsWith('v:') ? 'done' : state, ...(state.startsWith('v:') ? { verdict: state.slice(2) } : {}), ...(agent ? { agent_id: agent } : {}) })}`,
      ),
    [state, agent],
  );
  const [sel, setSel] = useState<number | null>(null);
  const [sampling, setSampling] = useState(false);
  useEffect(() => {
    if (data && !data.items.some((c) => c.id === sel)) setSel(data.items[0]?.id ?? null);
  }, [data, sel]);
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const cur = data.items.find((c) => c.id === sel);
  const agents = [...new Map(data.items.map((c) => [c.agent.id, c.agent.name])).entries()];

  return (
    <div className="page">
      <PageHead
        title="对话抽检"
        sub="从线上对话里抽样复核：回答是否准确、有没有乱承诺、错误解读政策、引发矛盾的话术"
        actions={
          me.can_write && (
            <button className="btn" onClick={() => setSampling(true)}>
              <Shuffle size={15} /> 手动抽样
            </button>
          )
        }
      />
      <Card flush>
        <div className="toolbar">
          <Seg
            value={state}
            onChange={setState}
            items={[
              { value: 'pending', label: '待复核', count: data.counts.pending },
              ...Object.entries(meta.verdicts).map(([k, v]) => ({ value: `v:${k}`, label: v, count: data.counts[k] })),
            ]}
          />
          <span className="grow" />
          <select
            className="select w-auto"
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
            aria-label="智能体"
          >
            <option value="">全部智能体</option>
            {agents.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {data.items.length === 0 ? (
          <Empty>{state === 'pending' ? '抽检池已经复核完了，可以手动再抽一批' : '没有记录'}</Empty>
        ) : (
          <div className="grid" style={{ gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)', gap: 0 }}>
            <ul
              className="list"
              style={{ borderRight: '1px solid var(--line)', maxHeight: 'calc(100vh - 290px)', overflowY: 'auto' }}
            >
              {data.items.map((c) => (
                <li
                  key={c.id}
                  className="clickable"
                  style={c.id === sel ? { background: 'var(--fill)' } : undefined}
                  {...press(() => setSel(c.id))}
                >
                  <div className="li-main">
                    <div className="li-title">{c.turns[0]?.q}</div>
                    <div className="li-sub">
                      {c.agent.name} · {c.community.name} · {dt(c.started_at)}
                    </div>
                  </div>
                  {c.rule_hits.length > 0 && <span className="tag danger">敏感</span>}
                  {c.verdict && (
                    <span
                      className={`tag ${c.verdict === 'wrong' || c.verdict === 'risk' ? 'danger' : c.verdict === 'excellent' ? 'ok' : ''}`}
                    >
                      {c.verdict_name}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {cur && <ReviewPanel key={cur.id} c={cur} onDone={reload} />}
          </div>
        )}
      </Card>
      {sampling && <SampleModal onClose={() => setSampling(false)} onDone={reload} />}
    </div>
  );
}

function ReviewPanel({ c, onDone }: { c: Conversation; onDone: () => void }) {
  const { meta } = useSession();
  const [verdict, setVerdict] = useState(c.verdict ?? '');
  const [note, setNote] = useState(c.review_note);
  const { busy, run } = useAction();
  return (
    <div style={{ padding: '18px 20px' }}>
      <div className="row wrap">
        <b>
          {c.agent.name}（{c.agent.scene_name}）
        </b>
        <span className="tag">{c.outcome_name}</span>
        {c.rule_names?.map((r) => (
          <span key={r} className="tag danger">
            {r}
          </span>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: 4 }}>
        #{c.id} · {c.community.name} · {c.user_label} · {dt(c.started_at, true)}
      </p>
      <div className="stack" style={{ margin: '16px 0', gap: 10 }}>
        {c.turns.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 对话轮次没有 id，顺序固定
          <div key={i} className="stack" style={{ gap: 8 }}>
            <div className="ai-msg me" style={{ animation: 'none' }}>
              <div className="bubble">
                <small>{c.role_name}</small>
                <p>{t.q}</p>
              </div>
            </div>
            <div className="ai-msg ai" style={{ animation: 'none' }}>
              <div className="bubble">
                <p>{t.a}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="section-title">复核结论</div>
      <div className="chips">
        {Object.entries(meta.verdicts).map(([k, v]) => (
          <button
            key={k}
            className={`chip${verdict === k ? ' on' : ''}`}
            aria-pressed={verdict === k}
            onClick={() => setVerdict(k)}
          >
            {v}
          </button>
        ))}
      </div>
      <textarea
        className="textarea"
        rows={3}
        style={{ marginTop: 12 }}
        placeholder={
          verdict === 'wrong' || verdict === 'risk'
            ? '必填：问题在哪，比如「引用了过期的 2025 年标准」'
            : '备注（选填）'
        }
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
        {c.reviewer && (
          <span className="muted small grow">
            上次 {c.reviewer.name} 复核于 {dt(c.reviewed_at)}
          </span>
        )}
        <button
          className="btn primary"
          disabled={busy || !verdict || ((verdict === 'wrong' || verdict === 'risk') && !note.trim())}
          onClick={async () => {
            const r = await run(
              () => api(`/api/risk/reviews/${c.id}`, { method: 'POST', json: { verdict, note } }),
              '已复核',
            );
            if (r) onDone();
          }}
        >
          提交复核
        </button>
      </div>
    </div>
  );
}

function SampleModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({ size: 20, scenes: [] as string[], days: 7 });
  const { busy, run } = useAction();
  return (
    <Modal
      title="手动抽样"
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              const r = await run(() => api<{ picked: number }>('/api/risk/sample', { method: 'POST', json: f }));
              if (r) {
                onDone();
                close();
              }
            }}
          >
            抽样
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="form-grid">
          <Field label="抽几条" htmlFor="s-size">
            <input
              id="s-size"
              type="number"
              min={1}
              max={200}
              className="input"
              value={f.size}
              onChange={(e) => setF({ ...f, size: Number(e.target.value) })}
            />
          </Field>
          <Field label="最近几天" htmlFor="s-days">
            <input
              id="s-days"
              type="number"
              min={1}
              max={90}
              className="input"
              value={f.days}
              onChange={(e) => setF({ ...f, days: Number(e.target.value) })}
            />
          </Field>
        </div>
        <div className="field">
          <span className="label">场景（不选 = 全部）</span>
          <MultiChips
            options={Object.entries(meta.scenes).map(([k, v]) => ({ value: k, label: v }))}
            value={f.scenes}
            onChange={(v) => setF({ ...f, scenes: v })}
          />
        </div>
        <p className="muted small">命中过风险规则、转人工、没解决的对话优先抽到。</p>
      </div>
    </Modal>
  );
}
