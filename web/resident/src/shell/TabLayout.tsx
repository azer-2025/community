import { House, MessageCircle, User } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import './shell.css';

const TABS = [
  { to: '/', label: '首页', icon: House },
  { to: '/chat', label: '管家', icon: MessageCircle },
  { to: '/mine', label: '我的', icon: User },
];

/** 底部导航：首页 / 管家 / 我的（docs/frontend.md 第 2 节）。我的工单从首页「查进度」和「我的」进入。 */
export default function TabLayout() {
  return (
    <div className="r-page">
      <div className="r-tab-body">
        <Outlet />
      </div>
      <nav className="r-tabbar">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end replace>
            <t.icon size={24} strokeWidth={1.8} />
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
