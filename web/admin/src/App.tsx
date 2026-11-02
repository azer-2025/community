import { LogOut, Siren } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { api, onUnauthorized, tokenStore } from './api';
import { beep } from './beep';
import { ago } from './format';
import { allowed, homeFor, NAV } from './nav';
import Alerts from './pages/Alerts';
import Dashboard from './pages/Dashboard';
import Elders from './pages/Elders';
import Export from './pages/Export';
import Handoffs from './pages/Handoffs';
import Houses from './pages/Houses';
import Login from './pages/Login';
import Notices from './pages/Notices';
import Platform from './pages/Platform';
import StaffPage from './pages/Staff';
import Tickets from './pages/Tickets';
import Workers from './pages/Workers';
import { type Session, SessionCtx, useSession } from './session';
import type { Alert, Me, Meta, Role } from './types';
import { Loading, Modal, Presence, ToastHost } from './ui';

const PAGES: Record<string, () => React.JSX.Element> = {
  '/': Dashboard,
  '/tickets': Tickets,
  '/workers': Workers,
  '/alerts': Alerts,
  '/elders': Elders,
  '/handoffs': Handoffs,
  '/notices': Notices,
  '/houses': Houses,
  '/export': Export,
  '/platform': Platform,
  '/staff': StaffPage,
};

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
  }, []);

  useEffect(() => onUnauthorized(logout), [logout]);

  useEffect(() => {
    if (!me && tokenStore.get()) {
      api<Me>('/api/auth/me')
        .then(setMe)
        .catch(() => tokenStore.clear())
        .finally(() => setBooting(false));
    }
  }, [me]);

  useEffect(() => {
    if (me) api<Meta>('/api/meta').then(setMeta);
  }, [me]);

  const session = useMemo<Session | null>(
    () =>
      me && meta
        ? { me, meta, logout, can: (...roles: Role[]) => me.role === 'admin' || roles.includes(me.role) }
        : null,
    [me, meta, logout],
  );

  if (booting || (me && !meta))
    return (
      <div className="boot">
        <Loading />
      </div>
    );
  return (
    <ToastHost>
      {session ? (
        <SessionCtx.Provider value={session}>
          <Shell />
        </SessionCtx.Provider>
      ) : (
        <Login
          onLogin={(user, token) => {
            tokenStore.set(token);
            setMe(user);
          }}
        />
      )}
    </ToastHost>
  );
}

function Shell() {
  const { me, logout } = useSession();
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i, me.role)) })).filter(
    (g) => g.items.length,
  );
  const watchAlerts = me.role === 'admin' || me.role === 'duty' || me.role === 'manager';
  const watchHandoffs = me.role === 'admin' || me.role === 'cs';
  const { counts, incoming, offline, dismiss } = usePulse(watchAlerts, watchHandoffs);
  const navigate = useNavigate();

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
                  <NavLink key={item.to} to={item.to} end={item.to === '/'} className="nav-item">
                    <i className="nav-ic" style={{ '--c': item.color } as CSSProperties}>
                      <item.icon size={14} strokeWidth={2.2} />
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
        <div className="side-user">
          <span className="avatar">{me.name.slice(-1)}</span>
          <div>
            <strong>{me.name}</strong>
            <small>{me.role_name}</small>
          </div>
          <button className="icon-btn" title="退出登录" onClick={logout}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          {groups
            .flatMap((g) => g.items)
            .map((item) => {
              const Page = PAGES[item.to];
              return <Route key={item.to} path={item.to} element={<Page />} />;
            })}
          <Route path="*" element={<Navigate to={homeFor(me.role)} replace />} />
        </Routes>
      </main>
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
