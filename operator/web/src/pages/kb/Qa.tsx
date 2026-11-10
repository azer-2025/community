import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Qa } from '../../api/types';
import {
  Card,
  Confirm,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  PageHead,
  useAction,
  useLoad,
} from '../../components/ui';
import { ago } from '../../format';
import { useSession } from '../../session';

/** 标准问答：物业费、维修时限、投诉渠道这类高频问题统一口径。检索时优先命中这里。 */
export default function QaPage() {
  const { me } = useSession();
  const { data, error, reload } = useLoad(() => api<Qa[]>('/api/kb/qa'));
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Qa | 'new' | null>(null);
  const [del, setDel] = useState<Qa | null>(null);
  const { run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows = data.filter(
    (s) => !q || s.question.includes(q) || s.answer.includes(q) || s.keywords.some((k) => k.includes(q)),
  );
  return (
    <div className="page">
      <PageHead
        title="标准问答"
        sub="高频问题的统一口径。智能体回答时先匹配这里，再查文档"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新增问答
            </button>
          )
        }
      />
      <Card flush>
        <div className="toolbar">
          <span className="muted small">共 {data.length} 条</span>
          <span className="grow" />
          <div className="search" style={{ width: 240 }}>
            <Search size={15} />
            <input
              className="input"
              placeholder="问题、答案、关键词"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>
        {rows.length === 0 ? (
          <Empty>没有问答</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: '24%' }}>问题</th>
                  <th>标准答案</th>
                  <th>关键词</th>
                  <th>知识库</th>
                  <th>更新</th>
                  {me.can_write && <th className="r">操作</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="cell-title">{s.question}</td>
                    <td className="sub">{s.answer}</td>
                    <td>
                      <div className="chips" style={{ gap: 4 }}>
                        {s.keywords.map((k) => (
                          <span key={k} className="tag soft">
                            {k}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="nowrap">{s.kb_name}</td>
                    <td className="nowrap muted">{ago(s.updated_at)}</td>
                    {me.can_write && (
                      <td className="r nowrap">
                        <button className="icon-btn" title="编辑" onClick={() => setEdit(s)}>
                          <Pencil size={15} />
                        </button>
                        <button className="icon-btn" title="删除" onClick={() => setDel(s)}>
                          <Trash2 size={15} />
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
      {edit && <QaEdit s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
      {del && (
        <Confirm
          title="删除问答"
          text={`删除「${del.question}」？`}
          okText="删除"
          danger
          onOk={() =>
            run(() => api(`/api/kb/qa/${del.id}`, { method: 'DELETE' }), '已删除').then((r) => {
              if (r) reload();
              return r;
            })
          }
          onClose={() => setDel(null)}
        />
      )}
    </div>
  );
}

function QaEdit({ s, onClose, onSaved }: { s: Qa | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    kb_id: s?.kb_id ?? meta.kbs[0]?.id ?? null,
    question: s?.question ?? '',
    answer: s?.answer ?? '',
    keywords: (s?.keywords ?? []).join('、'),
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title={s ? '编辑问答' : '新增问答'}
      onClose={onClose}
      width={600}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.question.trim() || !f.answer.trim()}
            onClick={async () => {
              const body = { ...f, keywords: f.keywords.split(/[、,，\s]+/).filter(Boolean) };
              const r = await run(
                () => api(s ? `/api/kb/qa/${s.id}` : '/api/kb/qa', { method: s ? 'PUT' : 'POST', json: body }),
                '已保存',
              );
              if (r) {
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
      <div className="stack">
        <Field label="所属知识库" htmlFor="q-kb">
          <select
            id="q-kb"
            className="select"
            value={f.kb_id ?? ''}
            onChange={(e) => setF({ ...f, kb_id: Number(e.target.value) })}
          >
            {meta.kbs.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="问题" required htmlFor="q-q">
          <input
            id="q-q"
            className="input"
            value={f.question}
            onChange={(e) => setF({ ...f, question: e.target.value })}
          />
        </Field>
        <Field label="标准答案" required help="金额、时限原样引用文件里的数字" htmlFor="q-a">
          <textarea
            id="q-a"
            className="textarea"
            rows={4}
            value={f.answer}
            onChange={(e) => setF({ ...f, answer: e.target.value })}
          />
        </Field>
        <Field label="关键词" help="用顿号或空格分开，提高匹配命中" htmlFor="q-k">
          <input
            id="q-k"
            className="input"
            value={f.keywords}
            onChange={(e) => setF({ ...f, keywords: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
