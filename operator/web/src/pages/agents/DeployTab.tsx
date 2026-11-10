import { Info } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { AgentDetail } from '../../api/types';
import { Card, MultiChips, useAction } from '../../components/ui';
import { useSession } from '../../session';

/** 投放：启用哪些小区、灰度小区、可访问角色、前端入口。改了立即生效（不进版本）。 */
export default function DeployTab({ agent: a, onSaved }: { agent: AgentDetail; onSaved: () => void }) {
  const { meta, me } = useSession();
  const [f, setF] = useState({
    communities: a.communities,
    gray_communities: a.gray_communities,
    roles: a.roles,
    entries: a.entries,
  });
  const { busy, run } = useAction();
  const ro = !me.can_write || a.status === 'archived';
  const comms = meta.communities.filter((c) => c.active || f.communities.includes(c.id));
  const dirty =
    JSON.stringify(f) !==
    JSON.stringify({
      communities: a.communities,
      gray_communities: a.gray_communities,
      roles: a.roles,
      entries: a.entries,
    });
  return (
    <div className="grid g2">
      <Card title="启用小区" hint="按小区开通">
        <MultiChips
          options={comms.map((c) => ({ value: c.id, label: `${c.name}${c.ai_enabled ? '' : '（AI 已关停）'}` }))}
          value={f.communities}
          disabled={ro}
          onChange={(v) =>
            setF((x) => ({ ...x, communities: v, gray_communities: x.gray_communities.filter((g) => v.includes(g)) }))
          }
        />
        <div className="section-title">灰度试用小区</div>
        <MultiChips
          options={comms.filter((c) => f.communities.includes(c.id)).map((c) => ({ value: c.id, label: c.name }))}
          value={f.gray_communities}
          disabled={ro}
          onChange={(v) => setF((x) => ({ ...x, gray_communities: v }))}
        />
        <p className="muted small" style={{ marginTop: 10 }}>
          新智能体先选 1 个小区灰度试用，收集反馈稳定后再「正式上线」铺开。
        </p>
      </Card>
      <div className="stack" style={{ gap: 16 }}>
        <Card title="可访问角色">
          <MultiChips
            options={Object.entries(meta.audiences).map(([k, v]) => ({
              value: k,
              label: v,
              disabled: a.audience !== 'resident' && k === 'resident',
            }))}
            value={f.roles}
            disabled={ro}
            onChange={(v) => setF((x) => ({ ...x, roles: v }))}
          />
          {a.audience !== 'resident' && (
            <p className="muted small" style={{ marginTop: 10 }}>
              这是给{a.audience_name}用的内部智能体，居民不可见。
            </p>
          )}
        </Card>
        <Card title="前端展示入口">
          <MultiChips
            options={Object.entries(meta.entries).map(([k, v]) => ({ value: k, label: v }))}
            value={f.entries}
            disabled={ro}
            onChange={(v) => setF((x) => ({ ...x, entries: v }))}
          />
        </Card>
        {!ro && (
          <Card>
            <div className="stack">
              <div className="notice-bar">
                <Info size={15} />
                投放配置改了立即生效，不用发布版本。
              </div>
              <button
                className="btn primary block"
                disabled={busy || !dirty || f.roles.length === 0}
                onClick={async () => {
                  const r = await run(
                    () => api(`/api/agents/${a.id}/deploy`, { method: 'PUT', json: f }),
                    '投放已更新',
                  );
                  if (r) onSaved();
                }}
              >
                保存投放
              </button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
