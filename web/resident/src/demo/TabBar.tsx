import { Handshake, LayoutGrid, User, Users } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { BUTLER_HEAD } from './ui';

/** 五格，管家在正中间（D-141）；顺序和 Stack.tsx 的 TAB_INDEX 一致 */
const TABS = [
  { to: '/demo/svc', icon: LayoutGrid, label: '服务' },
  { to: '/demo/community', icon: Users, label: '社区' },
  { to: '/demo/', icon: null, label: '管家', end: true },
  { to: '/demo/opc', icon: Handshake, label: 'OPC' },
  { to: '/demo/mine', icon: User, label: '我的' },
];

/**
 * 底部菜单：整个演示只有一份，挂在导航栈上（Stack.tsx），切页时不跟着页面重画，
 * 选中底色是同一块，滑到新位置（以前每页各一份，淡入淡出时两份叠着，底色一闪一跳）。
 * home：在管家（对话页）上，跟着抽屉右移变淡、键盘起来时收下去（demo.css 的 .dm-tabs.home）；
 * 其余标签页上一直在位，二级页推进来时被盖住。
 */
export function TabBar({ active, home, standalone = false }: { active: number; home: boolean; standalone?: boolean }) {
  const cls = home ? ' home' : '';
  return (
    <>
      <div className={`dm-tabfade${cls}`} />
      <nav className={`dm-tabs dm-glass${cls}`}>
        <span
          className={`dm-tab-pill${TABS[active].icon ? '' : ' off'}`}
          style={{ transform: `translateX(${active * 100}%)` }}
        />
        {TABS.map((t, i) => (
          <NavLink
            key={t.to}
            to={standalone && i === active ? '/s/community/' : t.to}
            end={t.end}
            className={`dm-tab${t.icon ? '' : ' dm-tab-ai'}${i === active ? ' on' : ''}`}
          >
            {t.icon ? (
              <t.icon size={24} strokeWidth={1.6} />
            ) : (
              <span className="dm-tab-bot">
                <img src={BUTLER_HEAD} alt="" draggable={false} />
              </span>
            )}
            {t.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
