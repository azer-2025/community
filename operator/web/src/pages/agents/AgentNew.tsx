import { Check, FilePlus2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { Template } from '../../api/types';
import { Card, Field, LoadError, Loading, PageHead, useAction, useLoad } from '../../components/ui';
import { useSession } from '../../session';

/** 新建智能体：先选模板（或空白），再填台账。建好是草稿，到详情里配置、测试、发布。 */
export default function AgentNew() {
  const { meta, me } = useSession();
  const navigate = useNavigate();
  const { data: tpls, error, reload } = useLoad(() => api<Template[]>('/api/library/templates'));
  const [sp] = useSearchParams();
  const [tpl, setTpl] = useState<number | null>(sp.get('tpl') ? Number(sp.get('tpl')) : null);
  const [f, setF] = useState({
    name: '',
    code: '',
    scene: 'repair',
    audience: 'resident',
    description: '',
    owner_id: me.id,
    business: '',
    sla: '',
    update_cycle: '每月',
  });
  const { busy, run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!tpls) return <Loading />;
  const set = (k: keyof typeof f, v: string | number) => setF((x) => ({ ...x, [k]: v }));
  const pick = (t: Template | null) => {
    setTpl(t?.id ?? null);
    if (t) setF((x) => ({ ...x, scene: t.scene, audience: t.audience, description: x.description || t.description }));
  };
  const codeOk = /^[a-z][a-z0-9-]{1,38}$/.test(f.code);

  return (
    <div className="page">
      <PageHead title="新建智能体" sub="从模板新建会带上提示词、欢迎语、兜底话术和工具，省去重复配置" />
      <Card title="1 · 选择模板">
        <div className="grid g3">
          <button
            className={`ai-skill${tpl === null ? ' on' : ''}`}
            style={tpl === null ? { borderColor: 'var(--primary)', background: 'var(--primary-bg)' } : undefined}
            onClick={() => pick(null)}
          >
            <FilePlus2 size={18} />
            <div>
              <b>空白智能体</b>
              <span>从零配置</span>
            </div>
            {tpl === null && <Check size={16} style={{ marginLeft: 'auto' }} />}
          </button>
          {tpls.map((t) => (
            <button
              key={t.id}
              className="ai-skill"
              style={tpl === t.id ? { borderColor: 'var(--primary)', background: 'var(--primary-bg)' } : undefined}
              onClick={() => pick(t)}
            >
              <FilePlus2 size={18} />
              <div>
                <b>{t.name}</b>
                <span>
                  {t.scene_name} · {t.audience_name} · 用过 {t.used} 次
                </span>
                <span>{t.description}</span>
              </div>
              {tpl === t.id && <Check size={16} style={{ marginLeft: 'auto', flex: 'none' }} />}
            </button>
          ))}
        </div>
      </Card>
      <Card title="2 · 资产台账" className="mt">
        <div className="form-grid">
          <Field label="名称" required htmlFor="a-name">
            <input
              id="a-name"
              className="input"
              value={f.name}
              maxLength={40}
              onChange={(e) => set('name', e.target.value)}
              placeholder="如：停车咨询"
            />
          </Field>
          <Field label="编码" required help="小写字母、数字、短横线，建好不能改" htmlFor="a-code">
            <input
              id="a-code"
              className="input mono"
              value={f.code}
              onChange={(e) => set('code', e.target.value.toLowerCase())}
              placeholder="parking-consult"
            />
          </Field>
          <Field label="场景" required htmlFor="a-scene">
            <select id="a-scene" className="select" value={f.scene} onChange={(e) => set('scene', e.target.value)}>
              {Object.entries(meta.scenes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="服务对象" required help="网格员、物业用的是内部智能体，居民看不到" htmlFor="a-aud">
            <select id="a-aud" className="select" value={f.audience} onChange={(e) => set('audience', e.target.value)}>
              {Object.entries(meta.audiences).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="负责人" htmlFor="a-owner">
            <select
              id="a-owner"
              className="select"
              value={f.owner_id}
              onChange={(e) => set('owner_id', Number(e.target.value))}
            >
              {meta.users
                .filter((u) => u.role !== 'tester')
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="更新周期" htmlFor="a-cycle">
            <input
              id="a-cycle"
              className="input"
              value={f.update_cycle}
              onChange={(e) => set('update_cycle', e.target.value)}
            />
          </Field>
          <Field label="对接业务" htmlFor="a-biz" help="对接哪些业务系统，如工单、房屋台账">
            <input id="a-biz" className="input" value={f.business} onChange={(e) => set('business', e.target.value)} />
          </Field>
          <Field label="SLA" htmlFor="a-sla" help="响应时效等服务承诺">
            <input id="a-sla" className="input" value={f.sla} onChange={(e) => set('sla', e.target.value)} />
          </Field>
          <Field label="服务范围说明" full htmlFor="a-desc">
            <textarea
              id="a-desc"
              className="textarea"
              rows={3}
              value={f.description}
              onChange={(e) => set('description', e.target.value)}
            />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 18, justifyContent: 'flex-end' }}>
          <button className="btn" onClick={() => navigate('/agents')}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim() || !codeOk}
            onClick={async () => {
              const r = await run(
                () => api<{ id: number }>('/api/agents', { method: 'POST', json: { ...f, template_id: tpl } }),
                '已新建（草稿）',
              );
              if (r) navigate(`/agents/${r.id}`, { replace: true });
            }}
          >
            建好去配置
          </button>
        </div>
      </Card>
    </div>
  );
}
