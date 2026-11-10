import { FilePlus2, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { Template } from '../../api/types';
import { Card, Field, LoadError, Loading, MultiChips, PageHead, Sheet, useAction, useLoad } from '../../components/ui';
import { ago } from '../../format';
import { useSession } from '../../session';

export default function Templates() {
  const { me } = useSession();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api<Template[]>('/api/library/templates'));
  const [edit, setEdit] = useState<Template | 'new' | null>(null);
  const canEdit = me.can_write && me.modules.includes('library');
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead
        title="智能体模板"
        sub="内部沉淀好的模板，新建智能体直接复用提示词、话术和工具，减少重复开发"
        actions={
          canEdit && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新增模板
            </button>
          )
        }
      />
      <div className="grid g3">
        {data.map((t) => (
          <Card
            key={t.id}
            title={t.name}
            extra={
              canEdit && (
                <button className="icon-btn" title="编辑" onClick={() => setEdit(t)}>
                  <Pencil size={15} />
                </button>
              )
            }
          >
            <div className="row wrap">
              <span className="tag soft">{t.scene_name}</span>
              <span className="tag">{t.audience_name}</span>
              <span className="muted small">
                用过 {t.used} 次 · {ago(t.updated_at)}更新
              </span>
            </div>
            <p className="sub" style={{ marginTop: 10, minHeight: 42 }}>
              {t.description}
            </p>
            <p className="muted small ellipsis" style={{ marginTop: 6 }}>
              工具：{t.tools.length ? t.tools.join('、') : '无'}
            </p>
            {me.can_write && (
              <button
                className="btn block"
                style={{ marginTop: 14 }}
                onClick={() => navigate(`/agents/new?tpl=${t.id}`)}
              >
                <FilePlus2 size={15} /> 用这个模板新建
              </button>
            )}
          </Card>
        ))}
      </div>
      {edit && <TemplateEdit tpl={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}

function TemplateEdit({ tpl, onClose, onSaved }: { tpl: Template | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    name: tpl?.name ?? '',
    scene: tpl?.scene ?? 'repair',
    audience: tpl?.audience ?? 'resident',
    description: tpl?.description ?? '',
    prompt: tpl?.prompt ?? '',
    welcome: tpl?.welcome ?? '',
    fallback: tpl?.fallback ?? '',
    tools: tpl?.tools ?? [],
    capabilities: tpl?.capabilities ?? { multi_turn: true, image: false, transfer: true },
  });
  const { busy, run } = useAction();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Sheet
      title={tpl ? `编辑模板：${tpl.name}` : '新增模板'}
      onClose={onClose}
      width={680}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim() || !f.prompt.trim() || !f.fallback.trim()}
            onClick={async () => {
              const r = await run(
                () =>
                  api(tpl ? `/api/library/templates/${tpl.id}` : '/api/library/templates', {
                    method: tpl ? 'PUT' : 'POST',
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
        <Field label="模板名称" required htmlFor="t-name">
          <input id="t-name" className="input" value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="场景" htmlFor="t-scene">
          <select id="t-scene" className="select" value={f.scene} onChange={(e) => set('scene', e.target.value)}>
            {Object.entries(meta.scenes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="服务对象" htmlFor="t-aud">
          <select id="t-aud" className="select" value={f.audience} onChange={(e) => set('audience', e.target.value)}>
            {Object.entries(meta.audiences).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="说明" htmlFor="t-desc">
          <input
            id="t-desc"
            className="input"
            value={f.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field label="提示词" required full htmlFor="t-prompt">
          <textarea
            id="t-prompt"
            className="textarea"
            rows={7}
            value={f.prompt}
            onChange={(e) => set('prompt', e.target.value)}
          />
        </Field>
        <Field label="欢迎语" full htmlFor="t-welcome">
          <input id="t-welcome" className="input" value={f.welcome} onChange={(e) => set('welcome', e.target.value)} />
        </Field>
        <Field label="兜底话术" required full htmlFor="t-fb">
          <textarea
            id="t-fb"
            className="textarea"
            rows={2}
            value={f.fallback}
            onChange={(e) => set('fallback', e.target.value)}
          />
        </Field>
        <div className="field full">
          <span className="label">工具</span>
          <MultiChips
            options={Object.entries(meta.tools).map(([k, t]) => ({
              value: k,
              label: t.name,
              disabled: f.audience === 'resident' && t.scope === 'internal',
            }))}
            value={f.tools}
            onChange={(v) => set('tools', v)}
          />
        </div>
      </div>
    </Sheet>
  );
}
