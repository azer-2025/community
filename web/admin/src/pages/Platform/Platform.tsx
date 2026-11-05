import { Copy, KeyRound, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Service } from '../../api/platform';
import {
  Badge,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  Stat,
  useLoad,
  useToast,
} from '../../components';
import { fmtTime } from '../../format';
import './platform.css';
import ServicesTab from './Services';

interface Usage {
  by_agent: Row[];
  by_tool: Row[];
  daily: { date: string; calls: number }[];
}
interface Row {
  name: string;
  calls: number;
  avg_ms: number;
  errors: number;
}
interface Log {
  id: number;
  at: string;
  trace_id: string;
  agent: string;
  service: string;
  tool: string;
  risk: string;
  duration_ms: number;
  ok: boolean;
  error: string;
  params: Record<string, unknown>;
  source: string;
  resident: string;
}
interface Client {
  id: number;
  name: string;
  token_prefix: string;
  scopes: string[];
  created_at: string;
  enabled: boolean;
}

type Tab = 'usage' | 'audit' | 'services' | 'clients';

export default function Platform() {
  const [tab, setTab] = useState<Tab>('usage');
  return (
    <div className="page">
      <PageHead
        title="审计与计量"
        sub="所有智能体经 MCP 网关调用工具，每次调用都记审计日志（时间、智能体、居民、工具、耗时、结果）"
      />
      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'usage', label: '调用计量' },
            { value: 'audit', label: '审计日志' },
            { value: 'services', label: 'MCP 服务' },
            { value: 'clients', label: '智能体令牌' },
          ]}
        />
      </div>
      {tab === 'usage' && <UsageTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'services' && <ServicesTab />}
      {tab === 'clients' && <ClientsTab />}
    </div>
  );
}

function UsageTab() {
  const [days, setDays] = useState('7');
  const [u] = useLoad(() => api<Usage>(`/api/platform/usage?days=${days}`), [days]);
  if (!u) return <Loading />;
  const total = u.by_agent.reduce((s, r) => s + r.calls, 0);
  const errors = u.by_agent.reduce((s, r) => s + r.errors, 0);
  const avg = total ? Math.round(u.by_agent.reduce((s, r) => s + r.avg_ms * r.calls, 0) / total) : 0;
  const max = Math.max(1, ...u.daily.map((d) => d.calls));
  const table = (rows: Row[]) => (
    <table className="table compact">
      <thead>
        <tr>
          <th>名称</th>
          <th className="r">调用</th>
          <th className="r">平均耗时</th>
          <th className="r">失败率</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td className="mono-soft">{r.name}</td>
            <td className="r">{r.calls}</td>
            <td className="r">{r.avg_ms} ms</td>
            <td className="r">
              <span className={r.errors / r.calls > 0.03 ? 'red' : 'muted'}>
                {((r.errors / r.calls) * 100).toFixed(1)}%
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      <div className="stats">
        <Stat label={`近 ${days} 天调用`} value={total.toLocaleString()} unit="次" />
        <Stat label="平均耗时" value={avg} unit="ms" />
        <Stat
          label="失败"
          value={errors}
          unit="次"
          foot={`${total ? ((errors / total) * 100).toFixed(1) : 0}%`}
          tone={errors / Math.max(total, 1) > 0.03 ? 'red' : undefined}
        />
        <Stat label="活跃智能体" value={u.by_agent.length} unit="个" />
      </div>
      <Card
        title="每日调用量"
        extra={
          <Segmented
            value={days}
            onChange={setDays}
            options={[
              { value: '7', label: '7 天' },
              { value: '30', label: '30 天' },
            ]}
          />
        }
      >
        <div className="bars slim">
          {u.daily.map((d) => (
            <div className="bar-col" key={d.date}>
              <div className="bar-track">
                <div className="bar" style={{ height: `${(d.calls / max) * 100}%` }}>
                  <span className="bar-num">{d.calls}</span>
                  <div className="bar-stack">
                    <i className="b-ai" style={{ flexGrow: 1 }} />
                  </div>
                </div>
              </div>
              <span className="bar-label">{d.date}</span>
            </div>
          ))}
        </div>
      </Card>
      <div className="grid-2">
        <Card title="按智能体" pad={false}>
          {table(u.by_agent)}
        </Card>
        <Card title="按工具" pad={false}>
          {table(u.by_tool)}
        </Card>
      </div>
    </>
  );
}

function AuditTab() {
  const [f, setF] = useState({ agent: '', tool: '', resident: '', failed: false });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({
    agent: applied.agent,
    tool: applied.tool,
    resident: applied.resident,
    page: String(page),
    ...(applied.failed ? { failed: 'true' } : {}),
  });
  const [data] = useLoad(() => api<{ total: number; items: Log[] }>(`/api/platform/audit?${qs}`), [applied, page]);
  const [usage] = useLoad(() => api<Usage>('/api/platform/usage?days=30'));
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied(f);
        }}
      >
        <select className="input sm" value={f.agent} onChange={(e) => setF({ ...f, agent: e.target.value })}>
          <option value="">全部智能体</option>
          {usage?.by_agent.map((r) => (
            <option key={r.name}>{r.name}</option>
          ))}
        </select>
        <select className="input sm" value={f.tool} onChange={(e) => setF({ ...f, tool: e.target.value })}>
          <option value="">全部工具</option>
          {usage?.by_tool.map((r) => (
            <option key={r.name}>{r.name}</option>
          ))}
        </select>
        <div className="search">
          <Search size={15} />
          <input
            placeholder="居民姓名 / 手机号"
            value={f.resident}
            onChange={(e) => setF({ ...f, resident: e.target.value })}
          />
        </div>
        <label className="switch-row">
          <input
            type="checkbox"
            className="switch"
            checked={f.failed}
            onChange={(e) => setF({ ...f, failed: e.target.checked })}
          />
          只看失败
        </label>
        <button className="btn">查询</button>
      </form>
      <div className="card">
        {!data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>没有匹配的调用</Empty>
        ) : (
          <table className="table compact">
            <thead>
              <tr>
                <th>时间</th>
                <th>智能体</th>
                <th>工具</th>
                <th>风险</th>
                <th>居民</th>
                <th className="r">耗时</th>
                <th>结果</th>
                <th>调用链</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td className="nowrap">{fmtTime(a.at)}</td>
                  <td>
                    {a.agent || <span className="muted">未识别</span>}
                    {!a.tool && a.source && <div className="audit-sub mono">来自 {a.source}</div>}
                  </td>
                  <td>
                    {a.tool ? (
                      <span className="mono-soft">
                        {a.service && `${a.service.replace('hys-', '')}.`}
                        {a.tool}
                      </span>
                    ) : (
                      <span className="muted">令牌校验</span>
                    )}
                    {Object.keys(a.params).length > 0 && (
                      <div className="audit-sub mono" title={JSON.stringify(a.params, null, 2)}>
                        {JSON.stringify(a.params)}
                      </div>
                    )}
                  </td>
                  <td>
                    {a.risk ? (
                      <Badge tone={a.risk === 'read' ? 'gray' : a.risk === 'write' ? 'blue' : 'red'}>
                        {{ read: '读', write: '写', trade: '交易' }[a.risk] ?? a.risk}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="sub-inline nowrap">{a.resident || '—'}</td>
                  <td className="r nowrap">{a.duration_ms} ms</td>
                  <td>{a.ok ? <Badge tone="green">成功</Badge> : <Badge tone="red">{a.error}</Badge>}</td>
                  <td className="mono muted">
                    <span className="audit-trace" title={a.trace_id}>
                      {a.trace_id}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && (
        <div className="pager">
          <span className="muted">共 {data.total} 条</span>
          <button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span>
            {page} / {pages}
          </span>
          <button className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </div>
      )}
    </>
  );
}

function ClientsTab() {
  const toast = useToast();
  const [list, reload] = useLoad(() => api<Client[]>('/api/platform/clients'));
  const [services] = useLoad(() => api<Service[]>('/api/platform/services'));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const [issued, setIssued] = useState('');
  const toggle = async (c: Client) => {
    try {
      await api(`/api/platform/clients/${c.id}/toggle`, { method: 'POST' });
      toast(c.enabled ? `已停用 ${c.name}，网关会拒绝它的调用` : `已启用 ${c.name}`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const submit = async () => {
    try {
      const r = await api<{ token: string }>('/api/platform/clients', { method: 'POST', json: { name, scopes } });
      setIssued(r.token);
      setCreating(false);
      setName('');
      setScopes([]);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <>
      <div className="toolbar end">
        <button className="btn primary" onClick={() => setCreating(true)}>
          <Plus size={16} />
          签发令牌
        </button>
      </div>
      <div className="card">
        {!list ? (
          <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>智能体</th>
                <th>令牌</th>
                <th>可调用的 MCP 服务</th>
                <th>签发时间</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className={c.enabled ? undefined : 'row-off'}>
                  <td>
                    <strong>{c.name}</strong>
                  </td>
                  <td className="mono">{c.token_prefix}••••••</td>
                  <td>
                    <div className="tags">
                      {c.scopes.map((s) => (
                        <Badge key={s}>{s}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="nowrap">{fmtTime(c.created_at, true)}</td>
                  <td>
                    <label className="switch-row">
                      <input
                        type="checkbox"
                        className="switch"
                        checked={c.enabled}
                        onChange={() => toggle(c)}
                        aria-label={c.enabled ? `停用 ${c.name}` : `启用 ${c.name}`}
                      />
                      {c.enabled ? '启用中' : '已停用'}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="foot-note">
        网关只认令牌对应的服务范围，停用后网关拒绝这个令牌的每一次调用，并记进审计日志；居民身份由网关注入，不接受智能体传入的用户编号。
      </p>
      <Presence>
        {creating && (
          <Modal
            title="签发智能体令牌"
            onClose={() => setCreating(false)}
            footer={
              <>
                <button className="btn" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button className="btn primary" disabled={!name || !scopes.length} onClick={submit}>
                  签发
                </button>
              </>
            }
          >
            <Field label="智能体名称">
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：报修质检智能体"
                autoFocus
              />
            </Field>
            <Field label="允许调用的服务">
              <div className="chips">
                {services?.map((s) => (
                  <button
                    type="button"
                    key={s.name}
                    className={`chip${scopes.includes(s.name) ? ' on' : ''}`}
                    onClick={() =>
                      setScopes(scopes.includes(s.name) ? scopes.filter((x) => x !== s.name) : [...scopes, s.name])
                    }
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </Field>
          </Modal>
        )}
      </Presence>
      <Presence>
        {issued && (
          <Modal
            title={
              <span className="drawer-title">
                <KeyRound size={18} />
                令牌已签发
              </span>
            }
            onClose={() => setIssued('')}
            width={500}
            footer={
              <button className="btn primary" onClick={() => setIssued('')}>
                我已保存
              </button>
            }
          >
            <p className="muted small">完整令牌只显示这一次，关闭后无法再查看。</p>
            <div className="token-box">
              <code>{issued}</code>
              <button
                className="icon-btn"
                title="复制"
                onClick={() => {
                  navigator.clipboard.writeText(issued);
                  toast('已复制');
                }}
              >
                <Copy size={15} />
              </button>
            </div>
          </Modal>
        )}
      </Presence>
    </>
  );
}
