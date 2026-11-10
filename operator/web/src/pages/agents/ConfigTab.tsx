import { Info } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { AgentDetail, Phrase } from '../../api/types';
import { Card, Field, MultiChips, Switch, useAction, useLoad } from '../../components/ui';
import { useSession } from '../../session';

const CAPS: { key: string; label: string; help: string }[] = [
  { key: 'multi_turn', label: '多轮追问', help: '信息不全时追问一句，再回答或办事' },
  { key: 'image', label: '看图', help: '允许居民发照片（如报修拍照）' },
  { key: 'transfer', label: '转人工', help: '答不了或命中风险时转人工客服 / 网格员' },
];

/** 配置：在某个版本的基础上改，保存成新版本（不马上生效，到「版本」里发布）。 */
export default function ConfigTab({ agent: a, onSaved }: { agent: AgentDetail; onSaved: () => void }) {
  const { meta, me } = useSession();
  const base = a.versions[0];
  const [f, setF] = useState({
    prompt: base?.prompt ?? '',
    welcome: base?.welcome ?? '',
    fallback: base?.fallback ?? '',
    kb_ids: base?.kb_ids ?? [],
    tools: base?.tools ?? [],
    capabilities: base?.capabilities ?? {},
    note: '',
  });
  const { data: phrases } = useLoad(() => api<Phrase[]>('/api/library/phrases'));
  const { busy, run } = useAction();
  const ro = !me.can_write || a.status === 'archived';
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const kbOpts = meta.kbs
    .filter((k) => k.scope === 'public' || a.communities.includes(k.community_id ?? -1) || f.kb_ids.includes(k.id))
    .map((k) => ({ value: k.id, label: `${k.name}${k.scope === 'community' ? '（私有）' : ''}` }));
  const toolOpts = Object.entries(meta.tools).map(([k, t]) => ({
    value: k,
    label: `${t.name}${t.scope === 'internal' ? ' · 内部' : ''}`,
    disabled: a.audience === 'resident' && t.scope === 'internal',
  }));
  const pick = (kind: string) =>
    (phrases ?? []).filter((p) => p.kind === kind && (!p.scenes.length || p.scenes.includes(a.scene)));

  return (
    <div className="grid g-2-1">
      <Card title="提示词与话术" hint={base ? `基于 v${base.number} 修改` : ''}>
        <div className="stack" style={{ gap: 16 }}>
          <Field label="系统提示词" required htmlFor="c-prompt" help="角色、任务、口径、边界；只依据知识库回答">
            <textarea
              id="c-prompt"
              className="textarea"
              rows={9}
              value={f.prompt}
              disabled={ro}
              onChange={(e) => set('prompt', e.target.value)}
            />
          </Field>
          <Field label="欢迎语" htmlFor="c-welcome">
            <div className="row">
              <input
                id="c-welcome"
                className="input"
                value={f.welcome}
                disabled={ro}
                onChange={(e) => set('welcome', e.target.value)}
              />
              <PhrasePick items={pick('welcome')} disabled={ro} onPick={(t) => set('welcome', t)} />
            </div>
          </Field>
          <Field label="兜底拒答话术" required htmlFor="c-fallback" help="答不了、资料里没有时说这句">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <textarea
                id="c-fallback"
                className="textarea"
                rows={2}
                style={{ minHeight: 60 }}
                value={f.fallback}
                disabled={ro}
                onChange={(e) => set('fallback', e.target.value)}
              />
              <PhrasePick
                items={[...pick('refuse'), ...pick('transfer')]}
                disabled={ro}
                onPick={(t) => set('fallback', t)}
              />
            </div>
          </Field>
        </div>
      </Card>
      <div className="stack" style={{ gap: 16 }}>
        <Card title="绑定知识库">
          <MultiChips options={kbOpts} value={f.kb_ids} onChange={(v) => set('kb_ids', v)} disabled={ro} />
          <p className="muted small" style={{ marginTop: 10 }}>
            小区私有库只列出已投放小区的。改了知识库里的文档，绑定它的智能体回答都会变。
          </p>
        </Card>
        <Card title="工具调用">
          <MultiChips options={toolOpts} value={f.tools} onChange={(v) => set('tools', v)} disabled={ro} />
          {a.audience === 'resident' && (
            <p className="muted small" style={{ marginTop: 10 }}>
              居民用的智能体不开放后台数据查询（标「内部」的工具）。
            </p>
          )}
        </Card>
        <Card title="能力开关">
          <div className="stack">
            {CAPS.map((c) => (
              <div key={c.key} className="row">
                <div className="grow">
                  <div style={{ fontWeight: 500 }}>{c.label}</div>
                  <div className="muted small">{c.help}</div>
                </div>
                <Switch
                  label={c.label}
                  on={!!f.capabilities[c.key]}
                  disabled={ro}
                  onChange={(v) => set('capabilities', { ...f.capabilities, [c.key]: v })}
                />
              </div>
            ))}
          </div>
        </Card>
        {!ro && (
          <Card>
            <div className="stack">
              <Field label="这一版改了什么" required htmlFor="c-note">
                <input
                  id="c-note"
                  className="input"
                  value={f.note}
                  maxLength={200}
                  placeholder="如：修复堵塞类问题误追问燃气"
                  onChange={(e) => set('note', e.target.value)}
                />
              </Field>
              <div className="notice-bar">
                <Info size={15} />
                {a.status === 'draft'
                  ? '草稿保存后立即用于测试面板。'
                  : '保存为新版本，不会马上生效；到「版本」里发布，或先在测试面板试。'}
              </div>
              <button
                className="btn primary block"
                disabled={busy || !f.prompt.trim() || !f.fallback.trim() || !f.note.trim()}
                onClick={async () => {
                  const r = await run(() =>
                    api<{ number: number }>(`/api/agents/${a.id}/versions`, { method: 'POST', json: f }),
                  );
                  if (r) {
                    setF((x) => ({ ...x, note: '' }));
                    onSaved();
                  }
                }}
              >
                保存为新版本 v{(a.versions[0]?.number ?? 0) + 1}
              </button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

function PhrasePick({ items, onPick, disabled }: { items: Phrase[]; onPick: (t: string) => void; disabled?: boolean }) {
  return (
    <select
      className="select w-auto"
      style={{ flex: 'none', width: 130 }}
      value=""
      disabled={disabled || !items.length}
      aria-label="从话术库选"
      onChange={(e) => {
        const p = items.find((x) => String(x.id) === e.target.value);
        if (p) onPick(p.text);
      }}
    >
      <option value="">从话术库选</option>
      {items.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title}
        </option>
      ))}
    </select>
  );
}
