import { type CSSProperties, useState } from 'react';
import { matchPath, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '../api/enterprise';
import { Empty } from '../components';
import { menuFor, type Service, visibleChildren } from '../services';
import { useSession } from '../session';
import AiDrawer from './AiDrawer';
import { suggestionsFor } from './aiSuggest';
import ServiceHost from './ServiceHost';
import Topbar from './Topbar';

/**
 * 登录后的外壳：左侧企业名、菜单（由各服务目录的 manifest.ts 自动汇总）；顶栏（AI 助手按钮、头像）；
 * 中间是服务页面，右侧是 AI 对话框（D-209）。
 */
export default function Shell() {
  const { me, logout } = useSession();
  const { member, enterprise } = me;
  const groups = menuFor(member.role);
  const services = groups.flatMap((g) => g.items);
  const [aiOpen, setAiOpen] = useAiOpen();
  const { pathname } = useLocation();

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
      </aside>
      <div className="work">
        <Topbar
          crumbs={crumbsOf(services, member.role, pathname)}
          name={member.name}
          roleName={member.department ? `${member.role_name} · ${member.department}` : member.role_name}
          aiOpen={aiOpen}
          onToggleAi={() => setAiOpen(!aiOpen)}
          onLogout={logout}
        />
        <div className="work-body">
          <main className="main">
            <div className="main-scroll">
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
            </div>
          </main>
          <AiDrawer open={aiOpen} onClose={() => setAiOpen(false)} suggestions={suggestionsFor(services)} />
        </div>
      </div>
    </div>
  );
}

/** 顶栏上的当前位置：服务名 › 子菜单名 */
function crumbsOf(services: Service[], role: Role, pathname: string) {
  const s = services.find((x) => matchPath({ path: `${x.path}*` }, pathname));
  if (!s) return [];
  const child = visibleChildren(s, role).find((c) => matchPath({ path: `${s.path}${c.path}/*` }, pathname));
  return child ? [s.name, child.name] : [s.name];
}

/** AI 对话框开没开记在这台电脑上，刷新、重新登录后保持原样 */
const AI_OPEN_KEY = 'hys-enterprise-ai-open';
function useAiOpen() {
  const [open, setOpen] = useState(() => localStorage.getItem(AI_OPEN_KEY) === '1');
  const set = (v: boolean) => {
    localStorage.setItem(AI_OPEN_KEY, v ? '1' : '0');
    setOpen(v);
  };
  return [open, set] as const;
}
