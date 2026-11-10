import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Rule } from '../../api/types';
import {
  Card,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  PageHead,
  Switch,
  useAction,
  useLoad,
} from '../../components/ui';
import { ago } from '../../format';
import { useSession } from '../../session';

/** 敏感词与拦截规则：社区专属风险词库，命中后拒答 / 转人工 / 只标记。 */
export default function Rules() {
  const { me } = useSession();
  const { data, error, reload } = useLoad(() => api<Rule[]>('/api/risk/rules'));
  const [edit, setEdit] = useState<Rule | 'new' | null>(null);
  const { run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const save = (r: Rule, enabled: boolean) =>
    run(
      () => api(`/api/risk/rules/${r.id}`, { method: 'PUT', json: { ...r, enabled } }),
      enabled ? '已启用' : '已停用',
    ).then((x) => x && reload());
  return (
    <div className="page">
      <PageHead
        title="敏感词与拦截规则"
        sub="信访、拆迁、邻里纠纷、物业矛盾等社区风险词；命中后按规则拒答兜底或自动转人工"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新增规则
            </button>
          )
        }
      />
      <Card flush>
        {data.length === 0 ? (
          <Empty>还没有规则</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>规则</th>
                  <th>关键词</th>
                  <th>处置</th>
                  <th>兜底话术</th>
                  <th className="r">近 7 天命中</th>
                  <th>启用</th>
                  {me.can_write && <th />}
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id} style={r.enabled ? undefined : { opacity: 0.55 }}>
                    <td className="nowrap">
                      <span className="cell-title">{r.name}</span>
                      <span className="cell-sub">
                        {r.category} · {ago(r.updated_at)}更新
                      </span>
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      <div className="chips" style={{ gap: 4 }}>
                        {r.words.map((w) => (
                          <span key={w} className="tag soft">
                            {w}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="nowrap">
                      <span className={`tag ${r.action === 'flag' ? 'dim' : r.action === 'transfer' ? 'solid' : ''}`}>
                        {r.action_name}
                      </span>
                    </td>
                    <td className="sub small" style={{ maxWidth: 320 }}>
                      {r.reply || '—'}
                    </td>
                    <td className="r num">{r.hits_7d}</td>
                    <td>
                      <Switch
                        label={r.enabled ? '停用' : '启用'}
                        on={r.enabled}
                        disabled={!me.can_write}
                        onChange={(v) => save(r, v)}
                      />
                    </td>
                    {me.can_write && (
                      <td className="r">
                        <button className="icon-btn" title="编辑" onClick={() => setEdit(r)}>
                          <Pencil size={15} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {edit && <RuleEdit r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}

interface Preview {
  in_text: string[];
  hits_30d: number;
  samples: { id: number; q: string; agent: string; words: string[] }[];
}

function RuleEdit({ r, onClose, onSaved }: { r: Rule | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    name: r?.name ?? '',
    category: r?.category ?? meta.rule_categories[0],
    words: (r?.words ?? []).join('、'),
    action: r?.action ?? 'transfer',
    reply: r?.reply ?? '',
    enabled: r?.enabled ?? true,
  });
  const [text, setText] = useState('');
  const [pv, setPv] = useState<Preview | null>(null);
  const { busy, run } = useAction();
  const words = f.words.split(/[、,，\s]+/).filter(Boolean);
  return (
    <Modal
      title={r ? `编辑规则：${r.name}` : '新增规则'}
      onClose={onClose}
      width={700}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim() || !words.length || (f.action !== 'flag' && !f.reply.trim())}
            onClick={async () => {
              const body = { ...f, words };
              const x = await run(
                () =>
                  api(r ? `/api/risk/rules/${r.id}` : '/api/risk/rules', { method: r ? 'PUT' : 'POST', json: body }),
                '已保存',
              );
              if (x) {
                onSaved();
                close();
              }
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="规则名称" required htmlFor="r-name">
          <input id="r-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="风险类别" htmlFor="r-cat">
          <select
            id="r-cat"
            className="select"
            value={f.category}
            onChange={(e) => setF({ ...f, category: e.target.value })}
          >
            {meta.rule_categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="关键词" required full help="用顿号或空格分开；问题或回答里出现任意一个就算命中" htmlFor="r-words">
          <input
            id="r-words"
            className="input"
            value={f.words}
            onChange={(e) => setF({ ...f, words: e.target.value })}
          />
        </Field>
        <Field label="处置方式" htmlFor="r-act">
          <select
            id="r-act"
            className="select"
            value={f.action}
            onChange={(e) => setF({ ...f, action: e.target.value })}
          >
            {Object.entries(meta.rule_actions).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <div />
        <Field label="兜底话术" required={f.action !== 'flag'} full htmlFor="r-reply">
          <textarea
            id="r-reply"
            className="textarea"
            rows={2}
            value={f.reply}
            onChange={(e) => setF({ ...f, reply: e.target.value })}
          />
        </Field>
      </div>
      <div className="section-title">预览命中效果</div>
      <div className="row">
        <input
          className="input"
          placeholder="输入一句话试试，比如「我要去上访」"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="btn"
          disabled={!words.length}
          onClick={async () => {
            const x = await run(() =>
              api<Preview>('/api/risk/rules/preview', { method: 'POST', json: { words, text } }),
            );
            if (x) setPv(x);
          }}
        >
          预览
        </button>
      </div>
      {pv && (
        <div className="stack" style={{ marginTop: 12 }}>
          {text && (
            <div className="notice-bar">
              {pv.in_text.length ? `这句话命中：${pv.in_text.join('、')}` : '这句话没有命中'}
            </div>
          )}
          <div className="sub small">
            近 30 天线上提问里有 <b>{pv.hits_30d}</b> 条会命中
            {pv.hits_30d > 30 ? '，命中太多可能误伤正常咨询，考虑把词改得更具体' : ''}：
          </div>
          <ul className="list card">
            {pv.samples.map((s) => (
              <li key={s.id}>
                <div className="li-main">
                  <div className="li-title">{s.q}</div>
                  <div className="li-sub">
                    {s.agent} · 命中 {s.words.join('、')}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
