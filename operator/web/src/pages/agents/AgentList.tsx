import { Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { AgentRow } from '../../api/types';
import { AgentStatus, Card, Empty, LoadError, Loading, PageHead, Seg, useLoad } from '../../components/ui';
import { ago, n } from '../../format';
import { useSession } from '../../session';

export default function AgentList() {
  const { me, meta } = useSession();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api<AgentRow[]>('/api/agents'));
  const [status, setStatus] = useState('all');
  const [scene, setScene] = useState('');
  const [comm, setComm] = useState('');
  const [q, setQ] = useState('');
  const kbName = useMemo(() => Object.fromEntries(meta.kbs.map((k) => [k.id, k.name])), [meta.kbs]);
  const commName = useMemo(() => Object.fromEntries(meta.communities.map((c) => [c.id, c.name])), [meta.communities]);

  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const count = (s: string) => data.filter((a) => a.status === s).length;
  const rows = data.filter(
    (a) =>
      (status === 'all' || a.status === status) &&
      (!scene || a.scene === scene) &&
      (!comm || a.communities.includes(Number(comm))) &&
      (!q || a.name.includes(q) || a.code.includes(q) || a.description.includes(q)),
  );

  return (
    <div className="page">
      <PageHead
        title="智能体资产"
        sub="全部智能体由运营团队自己生产、维护：配置、版本、投放、负责人和 SLA 都记在这里"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => navigate('/agents/new')}>
              <Plus size={16} /> 新建智能体
            </button>
          )
        }
      />
      <Card flush>
        <div className="toolbar">
          <Seg
            value={status}
            onChange={setStatus}
            items={[
              { value: 'all', label: '全部', count: data.length },
              ...['online', 'gray', 'testing', 'draft', 'offline', 'archived'].map((s) => ({
                value: s,
                label: meta.agent_status[s],
                count: count(s),
              })),
            ]}
          />
          <span className="grow" />
          <select className="select w-auto" value={scene} onChange={(e) => setScene(e.target.value)} aria-label="场景">
            <option value="">全部场景</option>
            {Object.entries(meta.scenes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select className="select w-auto" value={comm} onChange={(e) => setComm(e.target.value)} aria-label="小区">
            <option value="">全部小区</option>
            {meta.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="search" style={{ width: 200 }}>
            <Search size={15} />
            <input className="input" placeholder="名称、编码、描述" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {rows.length === 0 ? (
          <Empty>没有符合条件的智能体</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>智能体</th>
                  <th>场景 · 小区</th>
                  <th>状态</th>
                  <th>版本</th>
                  <th>绑定知识库</th>
                  <th>工具</th>
                  <th>负责人</th>
                  <th className="r">调用（30 天）</th>
                  <th className="r">投诉</th>
                  <th>更新</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="clickable" onClick={() => navigate(`/agents/${a.id}`)}>
                    <td style={{ maxWidth: 240 }}>
                      <span className="cell-title">{a.name}</span>
                      <span className="cell-sub mono">{a.code}</span>
                    </td>
                    <td>
                      {a.scene_name}
                      <span className="cell-sub">
                        {a.communities.length === 0
                          ? '未投放'
                          : a.communities.length >= meta.communities.filter((c) => c.active).length
                            ? '全部小区'
                            : a.communities.map((c) => commName[c]).join('、')}
                        {a.audience !== 'resident' && ` · 仅${a.audience_name}`}
                      </span>
                    </td>
                    <td>
                      <AgentStatus status={a.status} name={a.status_name} enabled={a.enabled} />
                    </td>
                    <td className="num">{a.version ? `v${a.version}` : '—'}</td>
                    <td style={{ maxWidth: 200 }}>
                      <span
                        className="ellipsis"
                        style={{ display: 'block' }}
                        title={a.kb_ids.map((k) => kbName[k]).join('、')}
                      >
                        {a.kb_ids.length ? (
                          a.kb_ids.map((k) => kbName[k]).join('、')
                        ) : (
                          <span className="muted">未绑定</span>
                        )}
                      </span>
                    </td>
                    <td className="num">{a.tools.length || <span className="muted">—</span>}</td>
                    <td className="nowrap">{a.owner?.name ?? '—'}</td>
                    <td className="r num">{n(a.calls)}</td>
                    <td className={`r num${a.complaints >= 10 ? ' danger-text' : ''}`}>{a.complaints}</td>
                    <td className="nowrap muted">{ago(a.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
