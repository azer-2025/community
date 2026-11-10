import {
  Bell,
  ChevronDown,
  ChevronRight,
  KeyRound,
  LogOut,
  Maximize,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { Field, Modal, useAction } from '../components/ui';
import { findPage, HOME, type MenuNode, sectionsFor } from '../nav';
import { useSession } from '../session';
import AiDrawer from './AiDrawer';
import Palette from './Palette';

const MINI_KEY = 'hys-op-side-mini';
const TABS_KEY = 'hys-op-tabs';
const AI_KEY = 'hys-op-ai-open';

/** 登录后的外壳：左侧菜单、顶栏、页签栏、页面区、右侧推送式 AI 抽屉。 */
export default function Shell({ children }: { children: (refreshKey: number) => ReactNode }) {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const sections = sectionsFor(me.modules);
  const menu = sections.flatMap((s) => s.items);
  const [mini, setMini] = useStored(MINI_KEY, false);
  const [aiOpen, setAiOpen] = useStored(AI_KEY, false);
  const [refresh, setRefresh] = useState(0);
  const [palette, setPalette] = useState(false);
  const [changing, setChanging] = useState(false);
  const [alerts, setAlerts] = useState(0);
  const tabs = useTabs(pathname);
  const page = findPage(pathname);

  // 顶栏铃铛：未处理告警数，每 30 秒刷新
  useEffect(() => {
    if (!me.modules.includes('risk')) return;
    let alive = true;
    const tick = () =>
      api<{ id: number }[]>('/api/risk/alerts?status=active').then(
        (l) => alive && setAlerts(l.length),
        () => {},
      );
    tick();
    const t = setInterval(tick, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [me.modules]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAiOpen(!aiOpen);
      }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [aiOpen, setAiOpen]);

  return (
    <div className={`app${mini ? ' mini' : ''}`}>
      <aside className="side">
        <div className="logo">
          <span className="logo-mark" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round">
              <path d="M5 19V10l7-5 7 5v9" />
              <path d="M10 19v-5h4v5" />
            </svg>
          </span>
          <div>
            <strong>汉阳澍运营平台</strong>
            <small>数字社区运营方 · 全项目统筹</small>
          </div>
        </div>
        <nav className="menu" aria-label="主菜单">
          {sections.map((s) => (
            <div className="menu-section" key={s.title}>
              <div className="menu-section-title">{s.title}</div>
              {s.items.map((m) => (
                <MenuGroup key={m.key} node={m} pathname={pathname} mini={mini} badge={m.key === 'risk' ? alerts : 0} />
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">独立原型 · 演示数据</div>
      </aside>

      <div className="work">
        <header className="topbar">
          <button className="icon-btn" title={mini ? '展开菜单' : '收起菜单'} onClick={() => setMini(!mini)}>
            {mini ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <button className="icon-btn" title="刷新当前页" onClick={() => setRefresh((r) => r + 1)}>
            <RotateCw size={17} />
          </button>
          <nav className="crumbs grow" aria-label="当前位置">
            {page?.group && (
              <>
                <span>{page.group}</span>
                <ChevronRight size={14} />
              </>
            )}
            <span className="here">{page?.label ?? ''}</span>
          </nav>
          <button className="top-search" onClick={() => setPalette(true)}>
            <Search size={15} />
            搜索页面、智能体
            <kbd>Ctrl K</kbd>
          </button>
          <button className="icon-btn" title="全屏" onClick={() => document.documentElement.requestFullscreen?.()}>
            <Maximize size={17} />
          </button>
          {me.modules.includes('risk') && (
            <button className="icon-btn" title={`未处理告警 ${alerts} 条`} onClick={() => navigate('/risk/alerts')}>
              <Bell size={18} />
              {alerts > 0 && <span className="dot">{alerts}</span>}
            </button>
          )}
          <button
            className={`ai-btn${aiOpen ? ' on' : ''}`}
            aria-expanded={aiOpen}
            aria-controls="ai-drawer"
            title="运营 AI 助手（Ctrl J）"
            onClick={() => setAiOpen(!aiOpen)}
          >
            <Sparkles size={15} />
            AI 助手
          </button>
          <UserMenu onPassword={() => setChanging(true)} onLogout={logout} />
        </header>
        <div className="tabsbar" role="tablist" aria-label="已打开的页面">
          {tabs.list.map((t) => (
            <div
              key={t.path}
              role="tab"
              tabIndex={0}
              aria-selected={t.path === pathname}
              className={`tab${t.path === pathname ? ' on' : ''}`}
              onClick={() => navigate(t.path)}
              onKeyDown={(e) => e.key === 'Enter' && navigate(t.path)}
            >
              {t.label}
              {t.path !== HOME.path && (
                <button
                  type="button"
                  className="x"
                  tabIndex={-1}
                  aria-label={`关闭 ${t.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = tabs.close(t.path);
                    if (t.path === pathname) navigate(next);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="work-body">
          <main className="main">
            <div className="main-scroll">{children(refresh)}</div>
          </main>
          <AiDrawer open={aiOpen} onClose={() => setAiOpen(false)} />
        </div>
      </div>
      {palette && <Palette menu={menu} onClose={() => setPalette(false)} />}
      {changing && <ChangePassword onClose={() => setChanging(false)} />}
    </div>
  );
}

function MenuGroup({
  node,
  pathname,
  mini,
  badge,
}: {
  node: MenuNode;
  pathname: string;
  mini: boolean;
  badge: number;
}) {
  const navigate = useNavigate();
  const active = node.path ? pathname === node.path : !!node.children?.some((c) => pathname.startsWith(c.path));
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  const Icon = node.icon;
  if (node.path)
    return (
      <div className="menu-group">
        <NavLink
          to={node.path}
          className={`menu-item leaf${active ? ' on' : ''}`}
          title={mini ? node.label : undefined}
        >
          <Icon size={18} />
          <span className="label">{node.label}</span>
        </NavLink>
      </div>
    );
  return (
    <div className={`menu-group${open ? ' open' : ''}`}>
      <button
        className={`menu-item${active ? ' on' : ''}`}
        aria-expanded={open}
        title={mini ? node.label : undefined}
        onClick={() => (mini ? navigate(node.children?.[0].path ?? '/') : setOpen(!open))}
      >
        <Icon size={18} />
        <span className="label">{node.label}</span>
        {badge > 0 && <span className="menu-badge">{badge}</span>}
        <ChevronDown size={15} className="menu-caret" />
      </button>
      <div className="menu-children">
        <div>
          {node.children?.map((c) => (
            <Fragment key={c.path}>
              {c.divider && <div className="menu-divider">{c.divider}</div>}
              <NavLink
                to={c.path}
                className={`menu-item leaf${pathname === c.path || (c.path === '/agents' && pathname.startsWith('/agents/')) ? ' on' : ''}`}
                tabIndex={open ? 0 : -1}
              >
                <span className="label">{c.label}</span>
              </NavLink>
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}

function UserMenu({ onPassword, onLogout }: { onPassword: () => void; onLogout: () => void }) {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="pop-wrap" ref={box}>
      <button
        className="avatar"
        aria-label="账号菜单"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {me.name.slice(-1)}
      </button>
      {open && (
        <div className="pop" role="menu">
          <div className="pop-head">
            <strong>{me.name}</strong>
            <small>
              {me.username} · {me.role_name}
            </small>
          </div>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPassword();
            }}
          >
            <KeyRound size={15} />
            修改密码
          </button>
          <button role="menuitem" onClick={onLogout}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      )}
    </div>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const { busy, run } = useAction();
  return (
    <Modal
      title="修改密码"
      onClose={onClose}
      width={420}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !old || pw.length < 8}
            onClick={async () => {
              const r = await run(
                () => api('/api/auth/password', { method: 'POST', json: { old, new: pw } }),
                '密码已修改',
              );
              if (r) close();
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="stack">
        <Field label="原密码" htmlFor="pw-old">
          <input id="pw-old" className="input" type="password" value={old} onChange={(e) => setOld(e.target.value)} />
        </Field>
        <Field label="新密码" help="至少 8 位" htmlFor="pw-new">
          <input id="pw-new" className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function useStored(key: string, initial: boolean) {
  const [v, setV] = useState(() => (localStorage.getItem(key) ?? (initial ? '1' : '0')) === '1');
  const set = (x: boolean) => {
    localStorage.setItem(key, x ? '1' : '0');
    setV(x);
  };
  return [v, set] as const;
}

/** 页签：打开过的页面，记在本机；首页（全局看板）固定不能关。 */
function useTabs(pathname: string) {
  const [list, setList] = useState<{ path: string; label: string }[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(TABS_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  useEffect(() => {
    const page = findPage(pathname);
    setList((l) => {
      let next = l.some((t) => t.path === HOME.path) ? l : [HOME, ...l];
      if (page && !next.some((t) => t.path === pathname))
        next = [...next, { path: pathname, label: page.label }].slice(-12);
      localStorage.setItem(TABS_KEY, JSON.stringify(next));
      return next;
    });
  }, [pathname]);
  const close = (path: string) => {
    const i = list.findIndex((t) => t.path === path);
    const next = list.filter((t) => t.path !== path);
    setList(next);
    localStorage.setItem(TABS_KEY, JSON.stringify(next));
    return (next[i - 1] ?? next[0] ?? HOME).path;
  };
  return { list, close };
}
