import { ArrowLeft, ChartColumnBig, Pencil, Power, PowerOff } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { AgentDetail as Detail } from '../../api/types';
import {
  AgentStatus,
  Card,
  Confirm,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  press,
  UTabs,
  useAction,
  useLoad,
} from '../../components/ui';
import { dt, n } from '../../format';
import { useSession } from '../../session';
import ConfigTab from './ConfigTab';
import DeployTab from './DeployTab';
import TestTab from './TestTab';
import VersionsTab from './VersionsTab';

type Tab = 'overview' | 'config' | 'versions' | 'deploy' | 'test' | 'feedback';
const ACTION: Record<string, { label: string; danger?: boolean; need?: string }> = {
  testing: { label: '转测试' },
  gray: { label: '灰度投放' },
  online: { label: '正式上线' },
  offline: { label: '下线', danger: true, need: '下线原因' },
  archived: { label: '归档', danger: true },
  draft: { label: '退回草稿' },
};

export default function AgentDetail() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'overview';
  const navigate = useNavigate();
  const { me, meta } = useSession();
  const { data: a, error, reload } = useLoad(() => api<Detail>(`/api/agents/${id}`), [id]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [kill, setKill] = useState(false);
  const [editing, setEditing] = useState(false);
  const { run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!a) return <Loading />;
  const setTab = (t: Tab) => setSp(t === 'overview' ? {} : { tab: t }, { replace: true });
  const latest = a.versions[0];
  const current = a.versions.find((v) => v.current);
  const canKill = ['testing', 'gray', 'online'].includes(a.status) && me.modules.includes('emergency') && me.can_write;

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 14 }}>
        <button className="btn sm ghost" onClick={() => navigate('/agents')}>
          <ArrowLeft size={15} /> 智能体列表
        </button>
      </div>
      <Card>
        <div className="row wrap" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div className="grow" style={{ minWidth: 260 }}>
            <div className="row wrap">
              <h1 style={{ fontSize: 20, fontWeight: 650 }}>{a.name}</h1>
              <AgentStatus status={a.status} name={a.status_name} enabled={a.enabled} />
              {current && <span className="tag">v{current.number} 生效中</span>}
              {latest && current && latest.number > current.number && (
                <span className="tag dim">v{latest.number} 待发布</span>
              )}
            </div>
            <p className="sub" style={{ marginTop: 6 }}>
              {a.description || '—'}
            </p>
            <p className="muted small" style={{ marginTop: 6 }}>
              <span className="mono">{a.code}</span> · {a.scene_name} · 服务{a.audience_name} · 负责人{' '}
              {a.owner?.name ?? '—'} · 近 30 天调用 {n(a.calls)} 次、投诉 {a.complaints} 条
            </p>
          </div>
          <div className="row wrap">
            <button className="btn" onClick={() => navigate(`/reports?agent=${a.id}`)}>
              <ChartColumnBig size={15} /> 报表
            </button>
            {me.can_write &&
              a.next_status.map((s) => (
                <button
                  key={s}
                  className={`btn${ACTION[s].danger ? '' : s === 'online' ? ' primary' : ''}`}
                  onClick={() => setConfirm(s)}
                >
                  {ACTION[s].label}
                </button>
              ))}
            {canKill &&
              (a.enabled ? (
                <button className="btn danger" onClick={() => setKill(true)}>
                  <PowerOff size={15} /> 紧急关停
                </button>
              ) : (
                <button
                  className="btn primary"
                  onClick={() =>
                    run(
                      () => api(`/api/agents/${a.id}/toggle`, { method: 'POST', json: { enabled: true } }),
                      '已恢复服务',
                    ).then((r) => r && reload())
                  }
                >
                  <Power size={15} /> 恢复服务
                </button>
              ))}
          </div>
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <UTabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'overview', label: '概览' },
            { value: 'config', label: '配置' },
            { value: 'versions', label: `版本（${a.versions.length}）` },
            { value: 'deploy', label: '投放' },
            { value: 'test', label: '测试面板' },
            { value: 'feedback', label: `反馈（${a.feedback.length}）` },
          ]}
        />
      </div>

      {tab === 'overview' && (
        <div className="grid g-2-1">
          <div className="stack" style={{ gap: 16 }}>
            <Card
              title="资产台账"
              extra={
                me.can_write && (
                  <button className="btn sm" onClick={() => setEditing(true)}>
                    <Pencil size={14} /> 编辑
                  </button>
                )
              }
            >
              <dl className="kv" style={{ margin: 0 }}>
                <div>
                  <dt>服务范围</dt>
                  <dd>{a.community_state.length ? a.community_state.map((c) => c.name).join('、') : '未投放'}</dd>
                </div>
                <div>
                  <dt>对接业务</dt>
                  <dd>{a.business || '—'}</dd>
                </div>
                <div>
                  <dt>负责人</dt>
                  <dd>{a.owner?.name ?? '—'}</dd>
                </div>
                <div>
                  <dt>更新周期</dt>
                  <dd>{a.update_cycle || '—'}</dd>
                </div>
                <div>
                  <dt>SLA</dt>
                  <dd>{a.sla || '—'}</dd>
                </div>
                <div>
                  <dt>前端入口</dt>
                  <dd>{a.entries.map((e) => meta.entries[e]).join('、') || '—'}</dd>
                </div>
                <div>
                  <dt>绑定知识库</dt>
                  <dd>{a.kb_ids.map((k) => meta.kbs.find((x) => x.id === k)?.name).join('、') || '—'}</dd>
                </div>
                <div>
                  <dt>关联工具</dt>
                  <dd>{a.tools.map((t) => meta.tools[t]?.name).join('、') || '—'}</dd>
                </div>
                <div>
                  <dt>建档时间</dt>
                  <dd>{dt(a.created_at, true)}</dd>
                </div>
              </dl>
            </Card>
            <Card title="各小区生效情况" flush>
              {a.community_state.length === 0 ? (
                <Empty>还没有投放到小区，到「投放」里选择</Empty>
              ) : (
                <ul className="list">
                  {a.community_state.map((c) => (
                    <li key={c.id}>
                      <div className="li-main">
                        <div className="li-title">{c.name}</div>
                      </div>
                      {c.gray && <span className="tag soft">灰度</span>}
                      <span
                        className="status-dot"
                        style={{ '--c': c.live ? 'var(--ok)' : 'var(--line-strong)' } as React.CSSProperties}
                      >
                        {c.live ? '居民可用' : '不可用'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card title="变更日志" flush>
            <ul className="list">
              {a.events.map((e) => (
                <li key={e.id} style={{ alignItems: 'flex-start' }}>
                  <div className="li-main">
                    <div className="row">
                      <b style={{ fontSize: 13.5 }}>{e.action}</b>
                      <span className="muted small">{dt(e.at)}</span>
                    </div>
                    <div className="small sub" style={{ marginTop: 2, whiteSpace: 'normal' }}>
                      {e.detail}
                    </div>
                    <div className="muted small">{e.actor?.name ?? '系统'}</div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {tab === 'config' && <ConfigTab agent={a} onSaved={reload} />}
      {tab === 'versions' && <VersionsTab agent={a} onChanged={reload} onTest={() => setTab('test')} />}
      {tab === 'deploy' && <DeployTab agent={a} onSaved={reload} />}
      {tab === 'test' && <TestTab agent={a} />}
      {tab === 'feedback' && (
        <Card flush>
          {a.feedback.length === 0 ? (
            <Empty>这个智能体还没有反馈</Empty>
          ) : (
            <ul className="list">
              {a.feedback.map((f) => (
                <li key={f.id} className="clickable" {...press(() => navigate(`/feedback/list?id=${f.id}`))}>
                  <span className="tag">{f.tag_name}</span>
                  <div className="li-main">
                    <div className="li-title">{f.content}</div>
                    <div className="li-sub">
                      #{f.id} · {f.source_name} · {f.community?.name ?? '—'} · {dt(f.created_at)}
                    </div>
                  </div>
                  <span
                    className={`tag ${f.status === 'pending' ? 'solid' : f.status === 'processing' ? 'soft' : 'dim'}`}
                  >
                    {f.status_name}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {confirm && (
        <Confirm
          title={`${ACTION[confirm].label}：${a.name}`}
          text={
            confirm === 'gray'
              ? `只在灰度小区（${
                  a.community_state
                    .filter((c) => c.gray)
                    .map((c) => c.name)
                    .join('、') || '未选'
                }）试用，稳定后再正式上线。`
              : confirm === 'online'
                ? `将在 ${a.community_state.length} 个小区对${a.roles.map((r) => meta.audiences[r]).join('、')}开放，当前生效版本 v${current?.number ?? '-'}。`
                : confirm === 'offline'
                  ? '下线后各小区立即不可用，居民看到兜底话术。'
                  : `状态改为「${meta.agent_status[confirm]}」。`
          }
          okText={ACTION[confirm].label}
          danger={ACTION[confirm].danger}
          need={ACTION[confirm].need}
          onOk={(reason) =>
            run(
              () => api(`/api/agents/${a.id}/status`, { method: 'POST', json: { status: confirm, reason } }),
              `已${ACTION[confirm].label}`,
            ).then((r) => {
              if (r) reload();
              return r;
            })
          }
          onClose={() => setConfirm(null)}
        />
      )}
      {kill && (
        <Confirm
          title={`紧急关停：${a.name}`}
          text="关停后所有小区、所有入口立即不可用，居民看到应急兜底话术并被引导到人工渠道。处理完再回来恢复。"
          okText="立即关停"
          danger
          need="关停原因（会记入审计日志）"
          onOk={(reason) =>
            run(
              () => api(`/api/agents/${a.id}/toggle`, { method: 'POST', json: { enabled: false, reason } }),
              '已紧急关停',
            ).then((r) => {
              if (r) reload();
              return r;
            })
          }
          onClose={() => setKill(false)}
        />
      )}
      {editing && <EditInfo agent={a} onClose={() => setEditing(false)} onSaved={reload} />}
    </div>
  );
}

function EditInfo({ agent: a, onClose, onSaved }: { agent: Detail; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    name: a.name,
    description: a.description,
    owner_id: a.owner?.id ?? null,
    business: a.business,
    sla: a.sla,
    update_cycle: a.update_cycle,
  });
  const { busy, run } = useAction();
  const set = (k: keyof typeof f, v: string | number | null) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal
      title="编辑资产台账"
      onClose={onClose}
      width={640}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim()}
            onClick={async () => {
              const r = await run(() => api(`/api/agents/${a.id}`, { method: 'PUT', json: f }), '已保存');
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
        <Field label="名称" required htmlFor="e-name">
          <input id="e-name" className="input" value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="负责人" htmlFor="e-owner">
          <select
            id="e-owner"
            className="select"
            value={f.owner_id ?? ''}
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
        <Field label="对接业务" htmlFor="e-biz">
          <input id="e-biz" className="input" value={f.business} onChange={(e) => set('business', e.target.value)} />
        </Field>
        <Field label="更新周期" htmlFor="e-cycle">
          <input
            id="e-cycle"
            className="input"
            value={f.update_cycle}
            onChange={(e) => set('update_cycle', e.target.value)}
          />
        </Field>
        <Field label="SLA" full htmlFor="e-sla">
          <input id="e-sla" className="input" value={f.sla} onChange={(e) => set('sla', e.target.value)} />
        </Field>
        <Field label="服务范围说明" full htmlFor="e-desc">
          <textarea
            id="e-desc"
            className="textarea"
            rows={3}
            value={f.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}
