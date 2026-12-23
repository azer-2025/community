import { useCallback, useEffect, useRef, useState } from 'react';
import { matchPath, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { type Board, getBoard } from '../api/shop';
import { useShopLive } from '../api/shopLive';
import { beep } from '../beep';
import { useToast } from '../components';
import { allowed, NAV, type NavGroup } from '../nav';
import { useSession } from '../session';
import Topbar from './Topbar';
import './shell.css';

/**
 * 登录后的外壳：左侧菜单、顶栏、页面路由，布局仿物业管理后台（web/admin）。
 * 新订单实时订阅：来了新的待接单，菜单角标更新、轻提示并响一声。
 */
export default function Shell() {
  const { me, logout } = useSession();
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((item) => allowed(item, me.user.role)) })).filter(
    (g) => g.items.length,
  );
  const { board, offline } = usePulse();
  const newOrders = board ? board.orders.filter((o) => o.status === 'new').length : 0;
  const { pathname } = useLocation();

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 32 32">
              <path d="M8 13h16l-1.5-5h-13z" />
              <path d="M9 13v10h14V13" />
              <rect x="13.5" y="17" width="5" height="6" rx="1" />
            </svg>
          </span>
          <div>
            <strong>汉阳澍社区</strong>
            <small>商户端后台</small>
          </div>
        </div>
        <nav>
          {groups.map((g) => (
            <div className="nav-group" key={g.title || 'home'}>
              {g.title && <div className="nav-title">{g.title}</div>}
              {g.items.map((item) => {
                const n = item.badge === 'orders' ? newOrders : 0;
                return (
                  <NavLink key={item.path} to={item.path} end={item.path === '/'} className="nav-item">
                    <i className="nav-ic">
                      <item.icon size={17} strokeWidth={1.9} />
                    </i>
                    <span>{item.label}</span>
                    {n > 0 && <b className="nav-badge hot">{n}</b>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        {offline && <div className="side-offline">与服务器连接中断，新订单可能无法及时提醒</div>}
      </aside>
      <div className="work">
        <Topbar
          crumbs={crumbsOf(groups, pathname)}
          name={me.user.name}
          roleName={me.user.role_name}
          merchantName={me.merchant.name}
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
                <Route path="*" element={<Navigate to={me.user.role === 'clerk' ? '/orders' : '/'} replace />} />
              </Routes>
            </div>
          </main>
        </div>
      </div>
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

/** 订阅今天的订单；新来的待接单弹一句、响一声。 */
function usePulse() {
  const { me } = useSession();
  const toast = useToast();
  const [board, setBoard] = useState<Board | null>(null);
  const [offline, setOffline] = useState(false);
  const seen = useRef<Set<number> | null>(null);
  const alive = useRef(true);

  const tick = useCallback(async () => {
    try {
      const b = await getBoard();
      if (!alive.current) return;
      setBoard(b);
      setOffline(false);
      const fresh = b.orders.filter((o) => o.status === 'new');
      if (seen.current) {
        const added = fresh.filter((o) => !seen.current?.has(o.id));
        if (added.length && me.user.notify.orders) {
          toast(added.length === 1 ? `来了新订单：${added[0].no}` : `来了 ${added.length} 个新订单`);
          beep();
        }
      }
      seen.current = new Set(fresh.map((o) => o.id));
    } catch {
      if (alive.current) setOffline(true);
    }
  }, [me.user.notify.orders, toast]);

  useEffect(() => {
    alive.current = true;
    void tick();
    return () => {
      alive.current = false;
    };
  }, [tick]);
  useShopLive(() => {
    void tick();
  });

  return { board, offline };
}
