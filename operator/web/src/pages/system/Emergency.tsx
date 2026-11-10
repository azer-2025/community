import { Power, PowerOff, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Brief } from '../../api/types';
import { Card, Confirm, LoadError, Loading, PageHead, Switch, useAction, useLoad } from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';

interface Status {
  platform_ai_enabled: boolean;
  fallback: string;
  agents: {
    id: number;
    name: string;
    status: string;
    status_name: string;
    enabled: boolean;
    scene_name: string;
    communities: number;
  }[];
  communities: { id: number; name: string; ai_enabled: boolean; active: boolean }[];
  logs: { id: number; action: string; target: string; detail: string; actor: Brief | null; at: string }[];
}

type Pending = { kind: 'platform' | 'agent' | 'community'; id?: number; name: string; enable: boolean };

/** 应急管理：一键关停单个智能体、整个小区或全平台的 AI；AI 不可用时的兜底话术引导到人工渠道。 */
export default function Emergency() {
  const { me, reloadMeta } = useSession();
  const { data, error, reload } = useLoad(() => api<Status>('/api/emergency'));
  const [pending, setPending] = useState<Pending | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const { busy, run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const can = me.can_write;
  const doIt = (p: Pending, reason: string) => {
    const req =
      p.kind === 'platform'
        ? api('/api/emergency/platform', { method: 'POST', json: { enabled: p.enable, reason } })
        : p.kind === 'agent'
          ? api(`/api/agents/${p.id}/toggle`, { method: 'POST', json: { enabled: p.enable, reason } })
          : api(`/api/tenants/communities/${p.id}/toggle`, { method: 'POST', json: { ai_enabled: p.enable, reason } });
    return run(() => req, p.enable ? '已恢复' : '已关停').then((r) => {
      if (r) {
        reload();
        reloadMeta();
      }
      return r;
    });
  };
  const offAgents = data.agents.filter((a) => !a.enabled).length;
  const offComms = data.communities.filter((c) => !c.ai_enabled).length;

  return (
    <div className="page">
      <PageHead title="应急管理" sub="发现重大回答错误、舆情风险时一键关停；关停后居民看到兜底话术，被引导到人工渠道" />
      <div className={`card stat${data.platform_ai_enabled ? '' : ' off'}`} style={{ alignItems: 'center' }}>
        <span className="stat-ic">
          <ShieldAlert size={22} />
        </span>
        <div className="stat-main">
          <strong style={{ fontSize: 17 }}>{data.platform_ai_enabled ? '全平台 AI 运行中' : '全平台 AI 已关停'}</strong>
          <span className="stat-foot">
            已关停智能体 <b>{offAgents}</b> 个 · 已关停小区 <b>{offComms}</b> 个
            {me.role !== 'admin' && ' · 全平台关停只有管理员能操作'}
          </span>
        </div>
        {me.role === 'admin' &&
          (data.platform_ai_enabled ? (
            <button
              className="btn danger"
              onClick={() => setPending({ kind: 'platform', name: '全平台', enable: false })}
            >
              <PowerOff size={15} /> 全平台关停
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() => setPending({ kind: 'platform', name: '全平台', enable: true })}
            >
              <Power size={15} /> 恢复全平台
            </button>
          ))}
      </div>

      <div className="grid g2 mt">
        <Card title="按智能体关停" hint="测试中、灰度、上线的" flush>
          <ul className="list">
            {data.agents.map((a) => (
              <li key={a.id}>
                <div className="li-main">
                  <div className="li-title">{a.name}</div>
                  <div className="li-sub">
                    {a.scene_name} · {a.status_name} · {a.communities} 个小区
                  </div>
                </div>
                {!a.enabled && <span className="tag danger">已关停</span>}
                <Switch
                  label={a.enabled ? `关停 ${a.name}` : `恢复 ${a.name}`}
                  on={a.enabled}
                  disabled={!can}
                  onChange={(v) => setPending({ kind: 'agent', id: a.id, name: a.name, enable: v })}
                />
              </li>
            ))}
          </ul>
        </Card>
        <div className="stack" style={{ gap: 16 }}>
          <Card title="按小区关停" flush>
            <ul className="list">
              {data.communities.map((c) => (
                <li key={c.id} style={c.active ? undefined : { opacity: 0.55 }}>
                  <div className="li-main">
                    <div className="li-title">{c.name}</div>
                    <div className="li-sub">
                      {c.active ? (c.ai_enabled ? 'AI 服务中' : 'AI 已关停') : '小区服务已停用'}
                    </div>
                  </div>
                  <Switch
                    label={c.ai_enabled ? `关停 ${c.name}` : `恢复 ${c.name}`}
                    on={c.ai_enabled}
                    disabled={!can || !c.active}
                    onChange={(v) => setPending({ kind: 'community', id: c.id, name: c.name, enable: v })}
                  />
                </li>
              ))}
            </ul>
          </Card>
          <Card title="应急兜底话术" hint="AI 不可用时居民看到">
            <textarea
              className="textarea"
              rows={3}
              disabled={!can}
              value={fallback ?? data.fallback}
              onChange={(e) => setFallback(e.target.value)}
            />
            {can && (
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
                <button
                  className="btn primary"
                  disabled={busy || fallback === null || !fallback.trim() || fallback === data.fallback}
                  onClick={() =>
                    run(
                      () => api('/api/emergency/fallback', { method: 'PUT', json: { text: fallback } }),
                      '已保存',
                    ).then((r) => {
                      if (r) {
                        setFallback(null);
                        reload();
                      }
                    })
                  }
                >
                  保存话术
                </button>
              </div>
            )}
          </Card>
        </div>
      </div>
      <Card title="应急操作记录" className="mt" flush>
        <ul className="list">
          {data.logs.length === 0 && <li className="muted">还没有应急操作</li>}
          {data.logs.map((l) => (
            <li key={l.id}>
              <span className={`tag ${/恢复/.test(l.action) ? '' : 'danger'}`}>{l.action}</span>
              <div className="li-main">
                <div className="li-title">{l.target}</div>
                <div className="li-sub">
                  {l.actor?.name ?? '—'} · {dt(l.at, true)} {l.detail && `· ${l.detail}`}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {pending && (
        <Confirm
          title={`${pending.enable ? '恢复' : '紧急关停'}：${pending.name}`}
          text={pending.enable ? '恢复后按投放配置继续服务。' : '立即生效：居民看到应急兜底话术，被引导到人工渠道。'}
          okText={pending.enable ? '恢复' : '立即关停'}
          danger={!pending.enable}
          need={pending.enable ? undefined : '关停原因（记入审计日志）'}
          onOk={(reason) => doIt(pending, reason)}
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
}
