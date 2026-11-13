import { NavLink } from 'react-router-dom';
import { SERVICES } from '../services';
import './kids.css';

/**
 * 儿童模式下几个儿童服务之间切换（D-135）：儿童模式没有首页宫格，回首页就进成长伙伴，
 * 所以在各儿童服务的首页放一排入口。只列标了 kids 的服务（docs/rules/children.md「儿童能用的服务」）。
 */
export function KidsSwitch({ current }: { current: string }) {
  const kids = SERVICES.filter((s) => s.kids);
  if (kids.length < 2) return null;
  return (
    <nav className="kd-switch" aria-label="儿童服务">
      {kids.map((s) => {
        const Icon = s.icon;
        return (
          <NavLink key={s.dir} to={s.path} className={`kd-switch-item ${s.dir === current ? 'on' : ''}`}>
            <span style={{ background: s.color }}>
              <Icon size={18} color="#fff" />
            </span>
            {s.name}
          </NavLink>
        );
      })}
    </nav>
  );
}
