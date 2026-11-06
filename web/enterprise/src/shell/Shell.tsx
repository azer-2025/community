import { LogOut } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { Empty } from '../components';
import { menuFor, visibleChildren } from '../services';
import { useSession } from '../session';
import ServiceHost from './ServiceHost';

/** 登录后的外壳：左侧企业名、菜单（由各服务目录的 manifest.ts 自动汇总）、当前成员；右侧是服务页面。 */
export default function Shell() {
  const { me, logout } = useSession();
  const { member, enterprise } = me;
  const groups = menuFor(member.role);
  const services = groups.flatMap((g) => g.items);

  return (
    <div className="shell">
      <aside className="side">
        <div className="e-org">
          <strong>{enterprise.name}</strong>
          {enterprise.address && <small>{enterprise.address}</small>}
        </div>
        <nav>
          {groups.map((g) => (
            <div className="nav-group" key={g.key}>
              <div className="nav-title">{g.label}</div>
              {g.items.map((s) => {
                const children = visibleChildren(s, member.role);
                return (
                  <div key={s.dir}>
                    <NavLink to={s.path} className="nav-item">
                      <i className="nav-ic" style={{ '--c': s.color } as CSSProperties}>
                        <s.icon size={14} strokeWidth={2.2} />
                      </i>
                      <span>{s.name}</span>
                    </NavLink>
                    {children.length > 0 && (
                      <div className="e-sub">
                        {children.map((c) => (
                          <NavLink key={c.path} to={`${s.path}${c.path}`} className="e-sub-item">
                            {c.name}
                          </NavLink>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="side-user">
          <span className="avatar">{member.name.slice(-1)}</span>
          <div>
            <strong>{member.name}</strong>
            <small>
              {member.role_name}
              {member.department && ` · ${member.department}`}
            </small>
          </div>
          <button className="icon-btn" title="退出登录" aria-label="退出登录" onClick={logout}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          {services.map((s) => (
            <Route key={s.dir} path={`${s.path}*`} element={<ServiceHost service={s} />} />
          ))}
          <Route
            path="*"
            element={
              services.length ? (
                <Navigate to={services[0].path} replace />
              ) : (
                <Empty>还没有可用的服务，请联系企业管理员</Empty>
              )
            }
          />
        </Routes>
      </main>
    </div>
  );
}
