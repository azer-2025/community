import { ChevronDown, ChevronRight, KeyRound, LogOut, Search, Sparkles } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { Field, Modal, useAction } from '../components/ui';
import { findPage, type MenuNode, sectionsFor } from '../nav';
import { useSession } from '../session';
import AiDrawer from './AiDrawer';
import BrandMark from './BrandMark';
import Palette from './Palette';

const AI_KEY = 'hys-op-ai-open';

/**
 * 登录后的外壳，和物业管理后台（web/admin）同一个样子：
 * 左侧菜单（分组小标题 + 可折叠的二级菜单）、顶栏（当前位置、搜索、AI 助手、头像）、页面区、右侧推送式 AI 抽屉。
 */
export default function Shell({ children }: { children: ReactNode }) {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  const sections = sectionsFor(me.modules);
  const menu = sections.flatMap((s) => s.items);
  const [aiOpen, setAiOpen] = useStored(AI_KEY, false);
  const [palette, setPalette] = useState(false);
  const [changing, setChanging] = useState(false);
  const [alerts, setAlerts] = useState(0);
  const page = findPage(pathname);

  // 合规管理菜单上的红点：未处理告警数，每 30 秒刷新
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
    <div className="app">
      <aside className="side">
        <div className="brand">
          <BrandMark />
          <div>
            <strong>汉阳澍社区</strong>
            <small>运营管理后台</small>
          </div>
        </div>
        <nav className="menu" aria-label="主菜单">
          {sections.map((s) => (
            <div className="nav-section" key={s.title}>
              <div className="nav-title">{s.title}</div>
              {s.items.map((m) => (
                <MenuGroup key={m.key} node={m} pathname={pathname} badge={m.key === 'risk' ? alerts : 0} />
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <div className="work">
        <header className="topbar">
          <nav className="crumbs" aria-label="当前位置">
            {page?.group && (
              <span>
                {page.group}
                <ChevronRight size={14} aria-hidden />
              </span>
            )}
            <span className="here">{page?.label ?? ''}</span>
          </nav>
          <button className="icon-btn" title="搜索页面、智能体（Ctrl K）" onClick={() => setPalette(true)}>
            <Search size={17} />
          </button>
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
        <div className="work-body">
          <main className="main">
            <div className="main-scroll">{children}</div>
          </main>
          <AiDrawer open={aiOpen} onClose={() => setAiOpen(false)} />
        </div>
      </div>
      {palette && <Palette menu={menu} onClose={() => setPalette(false)} />}
      {changing && <ChangePassword onClose={() => setChanging(false)} />}
    </div>
  );
}

function MenuGroup({ node, pathname, badge }: { node: MenuNode; pathname: string; badge: number }) {
  const active = node.path ? pathname === node.path : !!node.children?.some((c) => pathname.startsWith(c.path));
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  const Icon = node.icon;
  if (node.path)
    return (
      <div className="menu-group">
        <NavLink to={node.path} className={`menu-item leaf${active ? ' on' : ''}`} title={node.label}>
          <i className="nav-ic">
            <Icon size={17} strokeWidth={1.9} />
          </i>
          <span className="label">{node.label}</span>
        </NavLink>
      </div>
    );
  return (
    <div className={`menu-group${open ? ' open' : ''}`}>
      <button
        className={`menu-item${active ? ' on' : ''}`}
        aria-expanded={open}
        title={node.label}
        onClick={() => setOpen(!open)}
      >
        <i className="nav-ic">
          <Icon size={17} strokeWidth={1.9} />
        </i>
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
