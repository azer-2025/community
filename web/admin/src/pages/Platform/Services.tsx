import {
  BellRing,
  BookOpen,
  CircleAlert,
  CircleCheck,
  Copy,
  Headset,
  HeartHandshake,
  type LucideIcon,
  MapPin,
  Play,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  Wrench,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client';
import type { Probe, Service, ToolSpec, TryResult } from '../../api/platform';
import { Empty, Field, Loading, Modal, Presence, Segmented, useClosing, useLoad, useToast } from '../../components';
import { ago } from '../../format';

const CATS: Record<string, { icon: LucideIcon; color: string }> = {
  身份: { icon: UserRound, color: '#007aff' },
  报修: { icon: Wrench, color: '#ff9500' },
  通知: { icon: BellRing, color: '#ff2d55' },
  养老: { icon: HeartHandshake, color: '#af52de' },
  客服: { icon: Headset, color: '#30b0c7' },
  知识: { icon: BookOpen, color: '#5856d6' },
  地图: { icon: MapPin, color: '#34c759' },
  其他: { icon: Puzzle, color: '#8e8e93' },
};
const CAT_NAMES = Object.keys(CATS);
const RISK: Record<string, { label: string; cls: string }> = {
  read: { label: '读', cls: 'r-read' },
  write: { label: '写', cls: 'r-write' },
  trade: { label: '交易', cls: 'r-trade' },
};

// 第三方密钥的写法：字面量 ${变量名}，后端连接时从环境变量换成真值
// biome-ignore lint/suspicious/noTemplateCurlyInString: 这里就是要显示 ${} 字面量
const ENV_HINT = '${环境变量名}';

/** 工具显示名：服务报了中文名（MCP 的 title）就用中文名，没报就用工具名。 */
const label = (t: { name: string; title: string }) => t.title || t.name;

type Scope = 'all' | 'builtin' | 'external' | 'off';

export default function ServicesTab() {
  const toast = useToast();
  const [list, reload] = useLoad(() => api<Service[]>('/api/platform/services'));
  const [scope, setScope] = useState<Scope>('all');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return (list ?? []).filter(
      (s) =>
        (scope === 'all' || (scope === 'off' ? !s.enabled : s.kind === scope)) &&
        (!cat || s.category === cat) &&
        (!kw ||
          [s.name, s.title, s.summary, ...s.tools.map((t) => `${t.title} ${t.name} ${t.description}`)]
            .join(' ')
            .toLowerCase()
            .includes(kw)),
    );
  }, [list, scope, cat, q]);

  if (!list) return <Loading />;
  const count = (f: (s: Service) => boolean) => list.filter(f).length;
  const calls = list.reduce((n, s) => n + s.stats.calls, 0);
  const errors = list.reduce((n, s) => n + s.stats.errors, 0);
  const open = list.find((s) => s.id === openId);

  const toggle = async (s: Service) => {
    await api(`/api/platform/services/${s.id}/toggle`, { method: 'POST' });
    toast(s.enabled ? `已停用 ${s.title}` : `已启用 ${s.title}`);
    reload();
  };

  return (
    <div className="mk">
      <aside className="mk-rail">
        <RailItem on={scope === 'all'} n={list.length} onClick={() => setScope('all')}>
          全部
        </RailItem>
        <RailItem on={scope === 'builtin'} n={count((s) => s.kind === 'builtin')} onClick={() => setScope('builtin')}>
          自建
        </RailItem>
        <RailItem
          on={scope === 'external'}
          n={count((s) => s.kind === 'external')}
          onClick={() => setScope('external')}
        >
          第三方
        </RailItem>
        <RailItem on={scope === 'off'} n={count((s) => !s.enabled)} onClick={() => setScope('off')}>
          已停用
        </RailItem>
        <div className="mk-rail-title">分类</div>
        {CAT_NAMES.filter((c) => list.some((s) => s.category === c)).map((c) => {
          const Icon = CATS[c].icon;
          return (
            <RailItem
              key={c}
              on={cat === c}
              n={count((s) => s.category === c)}
              onClick={() => setCat(cat === c ? '' : c)}
            >
              <Icon size={15} style={{ color: CATS[c].color }} />
              {c}
            </RailItem>
          );
        })}
      </aside>

      <section className="mk-main">
        <div className="mk-top">
          <div className="mk-sum">
            <b>{list.length}</b> 个服务 · <b>{list.reduce((n, s) => n + s.tools.length, 0)}</b> 个工具 · 近 7 天调用{' '}
            <b>{calls.toLocaleString()}</b> 次{calls > 0 && <> · 失败率 {((errors / calls) * 100).toFixed(1)}%</>}
          </div>
          <span className="grow" />
          <div className="search">
            <Search size={15} />
            <input placeholder="搜服务名、工具名、说明" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Plus size={15} />
            接入 MCP 服务
          </button>
        </div>

        {shown.length === 0 ? (
          <Empty>没有符合条件的服务</Empty>
        ) : (
          <div className="mk-grid">
            {shown.map((s) => (
              <ServiceCard key={s.id} s={s} onOpen={() => setOpenId(s.id)} onToggle={() => toggle(s)} />
            ))}
          </div>
        )}
      </section>

      <Presence>
        {open && (
          <ServiceSheet s={open} onClose={() => setOpenId(null)} onChanged={reload} onToggle={() => toggle(open)} />
        )}
      </Presence>
      <Presence>
        {adding && (
          <AddDialog
            onClose={() => setAdding(false)}
            onDone={(id) => {
              setAdding(false);
              reload();
              setOpenId(id);
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function RailItem({ on, n, onClick, children }: { on: boolean; n: number; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`mk-rail-item${on ? ' on' : ''}`} onClick={onClick}>
      {children}
      <span className="grow" />
      <span className="mk-n">{n}</span>
    </button>
  );
}

function CatIcon({ category, size = 40 }: { category: string; size?: number }) {
  const c = CATS[category] ?? CATS.其他;
  const Icon = c.icon;
  return (
    <span className="mk-icon" style={{ width: size, height: size, color: c.color, background: `${c.color}1a` }}>
      <Icon size={size * 0.48} strokeWidth={2} />
    </span>
  );
}

function Spark({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  return (
    <span className="mk-spark" aria-hidden>
      {data.map((v, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定 7 天，位置就是日期
        <i key={i} style={{ height: `${Math.max(8, (v / max) * 100)}%`, opacity: v ? 1 : 0.35 }} />
      ))}
    </span>
  );
}

function ServiceCard({ s, onOpen, onToggle }: { s: Service; onOpen: () => void; onToggle: () => void }) {
  const risky = s.tools.filter((t) => t.risk !== 'read').length;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 卡片点开详情是鼠标快捷方式；键盘用标题按钮
    <article className={`mk-card${s.enabled ? '' : ' off'}`} onClick={onOpen}>
      <header>
        <CatIcon category={s.category} />
        <div className="mk-head">
          <button className="mk-title" onClick={onOpen}>
            {s.title}
          </button>
          <span className="mk-name">{s.name}</span>
        </div>
        <span className={`mk-kind ${s.kind}`}>{s.kind === 'builtin' ? '自建' : '第三方'}</span>
      </header>
      <p className="mk-summary">{s.summary || '服务没有提供说明'}</p>
      <div className="mk-tools">
        {s.tools.slice(0, 4).map((t) => (
          <span key={t.name} className="mk-tool" title={t.name}>
            {label(t)}
          </span>
        ))}
        {s.tools.length > 4 && <span className="mk-more">+{s.tools.length - 4}</span>}
      </div>
      <footer>
        <Spark data={s.stats.daily} />
        <span className="mk-foot-text">
          {s.stats.calls > 0 ? `近 7 天 ${s.stats.calls} 次` : '近 7 天没有调用'}
          <em>
            {s.tools.length} 个工具{risky > 0 && ` · ${risky} 个会改数据`}
          </em>
        </span>
        <span className="grow" />
        <input
          type="checkbox"
          className="switch"
          checked={s.enabled}
          onClick={(e) => e.stopPropagation()}
          onChange={onToggle}
          aria-label={s.enabled ? '停用' : '启用'}
        />
      </footer>
    </article>
  );
}

type SheetTab = 'tools' | 'try' | 'stats';

function ServiceSheet({
  s,
  onClose,
  onChanged,
  onToggle,
}: {
  s: Service;
  onClose: () => void;
  onChanged: () => void;
  onToggle: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<SheetTab>('tools');
  const [syncing, setSyncing] = useState(false);
  const [tryTool, setTryTool] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const closing = useClosing();

  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closing]);

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api<{ tools: ToolSpec[] }>(`/api/platform/services/${s.id}/sync`, { method: 'POST' });
      toast(`已刷新，共 ${r.tools.length} 个工具`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSyncing(false);
    }
  };
  const remove = async () => {
    await api(`/api/platform/services/${s.id}`, { method: 'DELETE' });
    toast(`已移除 ${s.title}`);
    onClose();
    onChanged();
  };
  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast('已复制');
  };

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭只是鼠标快捷方式，键盘用 Esc
    <div
      className={`sheet-mask${closing ? ' closing' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={s.title}>
        <div className="sheet-head">
          <CatIcon category={s.category} size={48} />
          <div className="mk-head">
            <h3>{s.title}</h3>
            <span className="mk-name">
              {s.name} · {s.kind === 'builtin' ? '自建' : '第三方'}
            </span>
          </div>
          <span className="grow" />
          <label className="switch-row small">
            {s.enabled ? '已启用' : '已停用'}
            <input type="checkbox" className="switch" checked={s.enabled} onChange={onToggle} />
          </label>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <p className="sheet-summary">{s.summary || '服务没有提供说明'}</p>
          <dl className="sheet-meta">
            <dt>负责</dt>
            <dd>{s.owner}</dd>
            <dt>地址</dt>
            <dd>
              <code>{s.url}</code>
              <button className="icon-btn sm" onClick={() => copy(s.url)} aria-label="复制地址">
                <Copy size={14} />
              </button>
            </dd>
            {s.header_keys.length > 0 && (
              <>
                <dt>请求头</dt>
                <dd>{s.header_keys.join('、')}</dd>
              </>
            )}
            {s.env_vars.length > 0 && (
              <>
                <dt>密钥</dt>
                <dd>
                  从环境变量读取：
                  {s.env_vars.map((v) => (
                    <code key={v}>{v}</code>
                  ))}
                </dd>
              </>
            )}
            <dt>工具清单</dt>
            <dd>
              {s.synced_at ? `${ago(s.synced_at)}从服务读取` : '还没从服务读取过'}
              <button className="btn sm" onClick={sync} disabled={syncing}>
                <RefreshCw size={13} className={syncing ? 'spin' : ''} />
                刷新工具
              </button>
            </dd>
          </dl>

          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'tools', label: `工具 ${s.tools.length}` },
              { value: 'try', label: '试调' },
              { value: 'stats', label: '近 7 天调用' },
            ]}
          />

          {tab === 'tools' && (
            <ToolList
              s={s}
              onTry={(name) => {
                setTryTool(name);
                setTab('try');
              }}
            />
          )}
          {tab === 'try' && <TryPanel s={s} initial={tryTool} />}
          {tab === 'stats' && <StatsPanel s={s} />}
        </div>

        {s.kind === 'external' && (
          <div className="sheet-foot">
            {removing ? (
              <>
                <span className="small">移除后智能体不能再调用它的工具</span>
                <span className="grow" />
                <button className="btn" onClick={() => setRemoving(false)}>
                  取消
                </button>
                <button className="btn danger" onClick={remove}>
                  确认移除
                </button>
              </>
            ) : (
              <button className="btn ghost-danger" onClick={() => setRemoving(true)}>
                <Trash2 size={14} />
                移除服务
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ToolList({ s, onTry }: { s: Service; onTry: (name: string) => void }) {
  if (s.tools.length === 0) return <Empty>服务没有报工具</Empty>;
  return (
    <ul className="tl-list">
      {s.tools.map((t) => (
        <li key={t.name}>
          <div className="tl-row">
            <strong className="tl-title">{label(t)}</strong>
            {t.title && <code className="tl-name">{t.name}</code>}
            <span className={`risk ${RISK[t.risk].cls}`}>{RISK[t.risk].label}</span>
            <span className="grow" />
            {t.risk === 'read' && (
              <button className="btn sm tl-try" onClick={() => onTry(t.name)}>
                <Play size={12} />
                试调
              </button>
            )}
          </div>
          <p className="tl-desc">{t.description || '没有说明'}</p>
          {t.params.length > 0 && (
            <div className="tl-params">
              {t.params.map((p) => (
                <div key={p.name} className="tl-param">
                  <span className="tl-plabel">{p.description || p.name}</span>
                  {!p.required && <span className="tl-opt">可选</span>}
                  {p.description && <code>{p.name}</code>}
                  <span className="tl-type">{p.type}</span>
                </div>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function TryPanel({ s, initial }: { s: Service; initial: string | null }) {
  const readable = s.tools.filter((t) => t.risk === 'read');
  const [name, setName] = useState(initial ?? readable[0]?.name ?? '');
  const tool = readable.find((t) => t.name === name);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TryResult | { error: string } | null>(null);

  if (readable.length === 0) return <Empty>这个服务没有只读工具。写、交易类工具会改业务数据，不在后台试调。</Empty>;

  const run = async () => {
    if (!tool) return;
    const body: Record<string, unknown> = {};
    try {
      for (const p of tool.params) {
        const raw = args[p.name]?.trim();
        if (!raw) continue;
        body[p.name] =
          p.type === 'integer' || p.type === 'number'
            ? Number(raw)
            : p.type === 'object' || p.type.endsWith('[]')
              ? JSON.parse(raw)
              : raw;
      }
    } catch {
      setResult({ error: '对象和列表参数要填 JSON' });
      return;
    }
    setRunning(true);
    setResult(null);
    try {
      setResult(
        await api<TryResult>(`/api/platform/services/${s.id}/try`, {
          method: 'POST',
          json: { tool: tool.name, arguments: body },
        }),
      );
    } catch (e) {
      setResult({ error: (e as Error).message });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="try">
      <div className="try-tools">
        {s.tools.map((t) => (
          <button
            key={t.name}
            className={`chip${t.name === name ? ' on' : ''}`}
            disabled={t.risk !== 'read'}
            title={t.risk !== 'read' ? '写、交易类工具不在后台试调' : undefined}
            onClick={() => {
              setName(t.name);
              setArgs({});
              setResult(null);
            }}
          >
            {label(t)}
          </button>
        ))}
      </div>
      {tool && (
        <>
          <p className="muted small">{tool.description}</p>
          {tool.params.map((p) => (
            <Field
              key={p.name}
              label={`${p.description || p.name}${p.required ? '' : '（可选）'}`}
              hint={`${p.name} · ${p.type}`}
            >
              <input
                className="input mono"
                value={args[p.name] ?? ''}
                placeholder={p.type}
                onChange={(e) => setArgs({ ...args, [p.name]: e.target.value })}
              />
            </Field>
          ))}
          {tool.params.length === 0 && <p className="muted small">这个工具没有参数</p>}
          <button className="btn primary" onClick={run} disabled={running}>
            <Play size={14} />
            {running ? '调用中…' : '调用'}
          </button>
          {s.kind === 'builtin' && <p className="muted small">后台试调不带居民身份，依赖身份的工具会返回未登录。</p>}
        </>
      )}
      {result && (
        <div className={`try-out${'error' in result || result.is_error ? ' bad' : ''}`}>
          <div className="try-out-head">
            {'error' in result || result.is_error ? <CircleAlert size={15} /> : <CircleCheck size={15} />}
            {'error' in result ? '调用失败' : result.is_error ? '工具返回错误' : '成功'}
            <span className="grow" />
            {!('error' in result) && <span>{result.duration_ms} ms</span>}
          </div>
          <pre>
            {'error' in result
              ? result.error
              : result.structured
                ? JSON.stringify(result.structured, null, 2)
                : result.text}
          </pre>
        </div>
      )}
    </div>
  );
}

function StatsPanel({ s }: { s: Service }) {
  const st = s.stats;
  if (st.calls === 0) return <Empty>近 7 天没有调用</Empty>;
  const max = Math.max(1, ...st.daily);
  const days = st.daily.map((_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  });
  const byTool = Object.entries(st.by_tool).sort((a, b) => b[1] - a[1]);
  const top = byTool[0]?.[1] ?? 1;
  return (
    <div className="svc-stats">
      <div className="stats-nums">
        <div>
          <b>{st.calls}</b>调用
        </div>
        <div>
          <b>{((st.errors / st.calls) * 100).toFixed(1)}%</b>失败率
        </div>
        <div>
          <b>{st.avg_ms}</b>平均耗时 ms
        </div>
      </div>
      <div className="stats-bars">
        {st.daily.map((v, i) => (
          <div key={days[i]} className="stats-bar">
            <span className="stats-v">{v}</span>
            <i style={{ height: `${(v / max) * 100}%` }} />
            <span className="stats-d">{days[i]}</span>
          </div>
        ))}
      </div>
      <ul className="stats-tools">
        {byTool.map(([name, n]) => (
          <li key={name}>
            <span title={name}>{label(s.tools.find((t) => t.name === name) ?? { name, title: '' })}</span>
            <span className="stats-track">
              <i style={{ width: `${(n / top) * 100}%` }} />
            </span>
            <span className="stats-n">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<{ k: string; v: string }[]>([]);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ name: '', title: '', category: '其他', summary: '' });
  const [saving, setSaving] = useState(false);

  const headerObj = () => Object.fromEntries(headers.filter((h) => h.k.trim()).map((h) => [h.k.trim(), h.v]));
  const test = async () => {
    setProbing(true);
    setErr('');
    setProbe(null);
    try {
      const p = await api<Probe>('/api/platform/services/probe', {
        method: 'POST',
        json: { url: url.trim(), headers: headerObj() },
      });
      setProbe(p);
      setF((old) => ({
        ...old,
        name:
          old.name ||
          p.server_name
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, ''),
        summary: old.summary || p.instructions,
      }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProbing(false);
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      const s = await api<Service>('/api/platform/services', {
        method: 'POST',
        json: { ...f, url: url.trim(), headers: headerObj() },
      });
      toast(`已接入 ${s.title}。先给智能体令牌加上权限，再启用`);
      onDone(s.id);
    } catch (e) {
      toast((e as Error).message, 'err');
      setSaving(false);
    }
  };

  return (
    <Modal
      title="接入 MCP 服务"
      onClose={onClose}
      width={600}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={!probe || saving || !f.name || f.title.length < 2}>
            {saving ? '接入中…' : '确认接入'}
          </button>
        </>
      }
    >
      <div className="add">
        <div className="add-step">
          <span className="add-no">1</span>
          <div className="grow">
            <Field label="服务地址" hint="Streamable HTTP 端点，一般以 /mcp 结尾">
              <input
                className="input mono"
                value={url}
                placeholder="https://mcp.example.com/mcp"
                onChange={(e) => {
                  setUrl(e.target.value);
                  setProbe(null);
                }}
              />
            </Field>
            {headers.map((h, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 请求头行没有稳定编号，只增删末尾
              <div key={i} className="add-header">
                <input
                  className="input sm mono"
                  placeholder="Authorization"
                  value={h.k}
                  onChange={(e) => setHeaders(headers.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))}
                />
                <input
                  className="input sm mono"
                  placeholder="Bearer ${MY_MCP_KEY}"
                  value={h.v}
                  onChange={(e) => setHeaders(headers.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))}
                />
                <button
                  className="icon-btn sm"
                  aria-label="删除请求头"
                  onClick={() => setHeaders(headers.filter((_, j) => j !== i))}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            <div className="add-row">
              <button className="btn sm" onClick={() => setHeaders([...headers, { k: '', v: '' }])}>
                <Plus size={13} />
                请求头
              </button>
              <span className="muted small">
                密钥不要直接填，写成 <code>{ENV_HINT}</code>，在服务器 .env 里配
              </span>
              <span className="grow" />
              <button className="btn primary sm" onClick={test} disabled={!/^https?:\/\//.test(url.trim()) || probing}>
                <Plug size={13} />
                {probing ? '连接中…' : '连接测试'}
              </button>
            </div>
            {err && (
              <div className="add-err">
                <CircleAlert size={15} />
                {err}
              </div>
            )}
          </div>
        </div>

        <div className={`add-step${probe ? '' : ' dim'}`}>
          <span className="add-no">2</span>
          <div className="grow">
            {probe ? (
              <>
                <div className="add-found">
                  <CircleCheck size={15} />
                  已连上 <b>{probe.server_name || '服务'}</b>，读到 {probe.tools.length} 个工具
                </div>
                <div className="add-tools">
                  {probe.tools.map((t) => (
                    <span key={t.name} className="add-tool">
                      {label(t)}
                      <span className={`risk ${RISK[t.risk].cls}`}>{RISK[t.risk].label}</span>
                    </span>
                  ))}
                </div>
                <div className="form-grid">
                  <Field label="中文名">
                    <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
                  </Field>
                  <Field label="服务名" hint="小写字母、数字、连字符">
                    <input
                      className="input mono"
                      value={f.name}
                      onChange={(e) => setF({ ...f, name: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="分类">
                  <div className="add-cats">
                    {CAT_NAMES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`chip${f.category === c ? ' on' : ''}`}
                        onClick={() => setF({ ...f, category: c })}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="简介">
                  <textarea
                    className="input"
                    rows={2}
                    value={f.summary}
                    onChange={(e) => setF({ ...f, summary: e.target.value })}
                  />
                </Field>
                <p className="muted small">接入后默认停用。给要用它的智能体令牌加上权限后再启用。</p>
              </>
            ) : (
              <p className="muted small add-wait">连接测试通过后，填写名称和分类</p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
