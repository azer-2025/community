import { Siren } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { matchPath, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Alert } from '../api/alerts';
import { api } from '../api/client';
import { beep } from '../beep';
import { Modal, Presence } from '../components';
import { ago } from '../format';
import { allowed, homeFor, NAV, type NavGroup } from '../nav';
import { useSession } from '../session';
import AiDrawer from './AiDrawer';
import { suggestionsFor } from './aiSuggest';
import ChangePassword from './ChangePassword';
import Topbar from './Topbar';
import './shell.css';

/**
 * 登录后的外壳：左侧菜单、顶栏（AI 助手按钮、头像）、页面路由、右侧 AI 对话框、新告警弹窗。
 * 菜单和路由由 nav.ts 从各页面目录自动汇总。
 */
export default function Shell() {
  const { me, logout } = useSession();
  const careDuty = me.username === 'care-demo-duty';
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((item) => (careDuty ? item.path === '/alerts' : allowed(item, me.role))),
  })).filter((g) => g.items.length);
  const watchAlerts = !careDuty && (me.role === 'admin' || me.role === 'duty' || me.role === 'manager');
  const watchHandoffs = me.role === 'admin' || me.role === 'cs';
  const { counts, incoming, offline, dismiss } = usePulse(watchAlerts, watchHandoffs);
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  const [aiOpen, setAiOpen] = useAiOpen();
  const { pathname } = useLocation();

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 32 32">
              <path d="M9 21V12l7-5 7 5v9" />
              <rect x="13.5" y="15" width="5" height="6" rx="1" />
            </svg>
          </span>
          <div>
            <strong>汉阳澍社区</strong>
            <small>物业管理后台</small>
          </div>
        </div>
        <nav>
          {groups.map((g) => (
            <div className="nav-group" key={g.title || 'home'}>
              {g.title && <div className="nav-title">{g.title}</div>}
              {g.items.map((item) => {
                const n = item.badge ? counts[item.badge] : 0;
                return (
                  <NavLink key={item.path} to={item.path} end={item.path === '/'} className="nav-item">
                    <i className="nav-ic">
                      <item.icon size={17} strokeWidth={1.9} />
                    </i>
                    <span>{item.label}</span>
                    {n > 0 && <b className={`nav-badge${item.badge === 'alerts' ? ' hot' : ''}`}>{n}</b>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        {offline && <div className="side-offline">与服务器连接中断，告警可能无法及时提醒</div>}
      </aside>
      <div className="work">
        <Topbar
          crumbs={crumbsOf(groups, pathname)}
          name={me.name}
          roleName={me.role_name}
          aiOpen={aiOpen}
          onToggleAi={careDuty ? undefined : () => setAiOpen(!aiOpen)}
          onChangePassword={() => setChanging(true)}
          onLogout={logout}
        />
        <div className="work-body">
          <main className="main">
            <div className="main-scroll">
              <Routes>
                {groups
                  .flatMap((g) => g.items)
                  .map((item) => {
                    const Page = item.component;
                    return <Route key={item.path} path={item.path} element={<Page />} />;
                  })}
                <Route path="*" element={<Navigate to={homeFor(me.role)} replace />} />
              </Routes>
            </div>
          </main>
          <AiDrawer
            key={me.id}
            open={!careDuty && aiOpen}
            onClose={() => setAiOpen(false)}
            suggestions={suggestionsFor(
              groups.flatMap((g) => g.items),
              pathname,
            )}
          />
        </div>
      </div>
      <Presence>{changing && <ChangePassword onClose={() => setChanging(false)} />}</Presence>
      <Presence>
        {incoming && (
          <Modal
            title={
              <span className="sos-title">
                <Siren size={20} /> {incoming.kind === 'sos' ? '紧急呼救' : '未报平安'}
              </span>
            }
            onClose={dismiss}
            width={440}
            footer={
              <>
                <button className="btn" onClick={dismiss}>
                  稍后
                </button>
                <button
                  className="btn danger"
                  onClick={() => {
                    dismiss();
                    navigate('/alerts');
                  }}
                >
                  去处置
                </button>
              </>
            }
          >
            <div className="sos-pop">
              <strong>
                {incoming.elder.name}（{incoming.elder.age} 岁）
              </strong>
              <span>
                {incoming.elder.house}
                {incoming.elder.lives_alone ? ' · 独居' : ''}
              </span>
              <span className="muted">
                {ago(incoming.created_at)} · 设备 {incoming.elder.device_id || '—'}
              </span>
              {incoming.elder.contacts[0] && (
                <span>
                  第一联系人：{incoming.elder.contacts[0].relation} {incoming.elder.contacts[0].name}{' '}
                  {incoming.elder.contacts[0].phone}
                </span>
              )}
            </div>
          </Modal>
        )}
      </Presence>
    </div>
  );
}

/** 顶栏上的当前位置：菜单分组 › 页面名（概览没有分组） */
function crumbsOf(groups: NavGroup[], pathname: string): string[] {
  for (const g of groups) {
    const item = g.items.find((i) => matchPath({ path: i.path, end: i.path === '/' }, pathname));
    if (item) return g.title ? [g.title, item.label] : [item.label];
  }
  return [];
}

/** AI 对话框开没开记在这台电脑上，刷新、重新登录后保持原样 */
const AI_OPEN_KEY = 'hys-admin-ai-open';
function useAiOpen() {
  const [open, setOpen] = useState(() => localStorage.getItem(AI_OPEN_KEY) === '1');
  const set = (v: boolean) => {
    localStorage.setItem(AI_OPEN_KEY, v ? '1' : '0');
    setOpen(v);
  };
  return [open, set] as const;
}

/** 每 3 秒查一次告警和待接入会话；出现新告警时响铃并弹窗。 */
function usePulse(watchAlerts: boolean, watchHandoffs: boolean) {
  const [counts, setCounts] = useState({ alerts: 0, handoffs: 0 });
  const [incoming, setIncoming] = useState<Alert | null>(null);
  const [offline, setOffline] = useState(false);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (watchAlerts) {
        const p = await api<{ active: number; latest_id: number }>('/api/alerts/pulse');
        if (!alive) return;
        setCounts((c) => ({ ...c, alerts: p.active }));
        if (seen.current !== null && p.latest_id > seen.current) {
          const list = await api<Alert[]>('/api/alerts');
          const fresh = list.find((a) => a.id === p.latest_id);
          if (alive && fresh) {
            setIncoming(fresh);
            beep();
          }
        }
        seen.current = p.latest_id;
      }
      if (watchHandoffs) {
        const list = await api<{ status: string }[]>('/api/handoffs');
        if (alive) setCounts((c) => ({ ...c, handoffs: list.filter((h) => h.status === 'waiting').length }));
      }
    };
    // 轮询失败不打断页面，但要让值班人员看到“连接中断”，否则会误以为没有告警
    const run = () =>
      tick().then(
        () => alive && setOffline(false),
        () => alive && setOffline(true),
      );
    run();
    const timer = setInterval(run, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [watchAlerts, watchHandoffs]);

  return { counts, incoming, offline, dismiss: () => setIncoming(null) };
}
