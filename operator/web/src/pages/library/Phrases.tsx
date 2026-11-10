import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Phrase } from '../../api/types';
import {
  Card,
  Confirm,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  MultiChips,
  PageHead,
  Seg,
  useAction,
  useLoad,
} from '../../components/ui';
import { ago } from '../../format';
import { useSession } from '../../session';

/** 公共话术库：拒答话术、引导人工话术、欢迎语，统一口径。智能体配置里可以直接选。 */
export default function Phrases() {
  const { me, meta } = useSession();
  const { data, error, reload } = useLoad(() => api<Phrase[]>('/api/library/phrases'));
  const [kind, setKind] = useState('all');
  const [edit, setEdit] = useState<Phrase | 'new' | null>(null);
  const [del, setDel] = useState<Phrase | null>(null);
  const { run } = useAction();
  const canEdit = me.can_write && me.modules.includes('library');
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows = data.filter((p) => kind === 'all' || p.kind === kind);
  return (
    <div className="page">
      <PageHead
        title="公共话术库"
        sub="拒答、引导人工、欢迎语统一口径；智能体配置里可以直接选用"
        actions={
          canEdit && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新增话术
            </button>
          )
        }
      />
      <Card flush>
        <div className="toolbar">
          <Seg
            value={kind}
            onChange={setKind}
            items={[
              { value: 'all', label: '全部', count: data.length },
              ...Object.entries(meta.phrase_kinds).map(([k, v]) => ({
                value: k,
                label: v,
                count: data.filter((p) => p.kind === k).length,
              })),
            ]}
          />
        </div>
        {rows.length === 0 ? (
          <Empty>没有话术</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>类型</th>
                  <th>标题</th>
                  <th>内容</th>
                  <th>适用场景</th>
                  <th>更新</th>
                  {canEdit && <th className="r">操作</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <span className="tag">{p.kind_name}</span>
                    </td>
                    <td className="nowrap cell-title">{p.title}</td>
                    <td style={{ maxWidth: 480 }}>{p.text}</td>
                    <td className="nowrap">
                      {p.scene_names.length ? p.scene_names.join('、') : <span className="muted">通用</span>}
                    </td>
                    <td className="nowrap muted">{ago(p.updated_at)}</td>
                    {canEdit && (
                      <td className="r nowrap">
                        <button className="icon-btn" title="编辑" onClick={() => setEdit(p)}>
                          <Pencil size={15} />
                        </button>
                        <button className="icon-btn" title="删除" onClick={() => setDel(p)}>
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
      {edit && <PhraseEdit p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
      {del && (
        <Confirm
          title="删除话术"
          text={`删除「${del.title}」？已经用了这段话术的智能体不受影响（配置里存的是文字）。`}
          okText="删除"
          danger
          onOk={() =>
            run(() => api(`/api/library/phrases/${del.id}`, { method: 'DELETE' }), '已删除').then((r) => {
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

function PhraseEdit({ p, onClose, onSaved }: { p: Phrase | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    kind: p?.kind ?? 'refuse',
    title: p?.title ?? '',
    text: p?.text ?? '',
    scenes: p?.scenes ?? [],
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title={p ? '编辑话术' : '新增话术'}
      onClose={onClose}
      width={600}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.title.trim() || !f.text.trim()}
            onClick={async () => {
              const r = await run(
                () =>
                  api(p ? `/api/library/phrases/${p.id}` : '/api/library/phrases', {
                    method: p ? 'PUT' : 'POST',
                    json: f,
                  }),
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
      <div className="form-grid">
        <Field label="类型" htmlFor="p-kind">
          <select id="p-kind" className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {Object.entries(meta.phrase_kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="标题" required htmlFor="p-title">
          <input
            id="p-title"
            className="input"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </Field>
        <Field label="内容" required full htmlFor="p-text">
          <textarea
            id="p-text"
            className="textarea"
            rows={4}
            value={f.text}
            onChange={(e) => setF({ ...f, text: e.target.value })}
          />
        </Field>
        <div className="field full">
          <span className="label">适用场景（不选 = 通用）</span>
          <MultiChips
            options={Object.entries(meta.scenes).map(([k, v]) => ({ value: k, label: v }))}
            value={f.scenes}
            onChange={(v) => setF({ ...f, scenes: v })}
          />
        </div>
      </div>
    </Modal>
  );
}
