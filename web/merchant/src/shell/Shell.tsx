import { LogOut, User } from 'lucide-react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { homeFor, pagesFor } from '../nav';
import { useSession } from '../session';
import Mine from './Mine';
import './shell.css';

/**
 * 登录后的外壳（docs/merchant.md 第 1 节）：电脑上左侧菜单；手机上底部导航（页面登记了 tab 的，加「我的」），
 * 其余页面放进「我的」的列表。菜单和路由都由 nav.ts 从各页面目录汇总。
 */
export default function Shell() {
  const { me, logout } = useSession();
  const pages = pagesFor(me.user.role);
  const tabs = pages.filter((p) => p.tab);
  return (
    <div className="m-shell">
      <aside className="m-side">
        <div className="brand">
          <strong>{me.merchant.name}</strong>
          <small>汉阳澍社区 · 商户端</small>
        </div>
        <nav>
          {pages.map((p) => (
            <NavLink key={p.path} to={p.path} className="nav-item">
              <p.icon size={17} strokeWidth={2} />
              <span>{p.label}</span>
            </NavLink>
          ))}
          <NavLink to="/mine" className="nav-item">
            <User size={17} strokeWidth={2} />
            <span>我的</span>
          </NavLink>
        </nav>
        <div className="m-side-user">
          <div>
            <strong>{me.user.name || me.user.phone}</strong>
            <small>{me.user.role_name}</small>
          </div>
          <button className="icon-btn" title="退出登录" aria-label="退出登录" onClick={logout}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className="m-main">
        <Routes>
          {pages.map((p) => (
            <Route key={p.path} path={p.path} element={<p.component />} />
          ))}
          <Route path="/mine" element={<Mine />} />
          <Route path="*" element={<Navigate to={homeFor(me.user.role)} replace />} />
        </Routes>
      </main>
      <nav className="m-tabbar">
        {tabs.map((p) => (
          <NavLink key={p.path} to={p.path}>
            <p.icon size={22} strokeWidth={1.8} />
            {p.label}
          </NavLink>
        ))}
        <NavLink to="/mine">
          <User size={22} strokeWidth={1.8} />
          我的
        </NavLink>
      </nav>
    </div>
  );
}
