import { ChevronRight, LogOut } from 'lucide-react';
import { Link } from 'react-router-dom';
import { pagesFor } from '../nav';
import { useSession } from '../session';

/** 我的：账号、商户和门店；手机上不在底部导航的页面从这里进。 */
export default function Mine() {
  const { me, logout } = useSession();
  const more = pagesFor(me.user.role).filter((p) => !p.tab);
  return (
    <div className="page m-mine">
      <section className="card m-me">
        <span className="avatar">{(me.user.name || '店').slice(-1)}</span>
        <div>
          <strong>{me.user.name || me.user.phone}</strong>
          <small>
            {me.user.role_name} · {me.user.phone}
          </small>
        </div>
      </section>
      <section className="card">
        <h3 className="m-sec">{me.merchant.name}</h3>
        <ul className="m-list">
          {me.merchant.store_list.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong>
              <span>
                {s.address}
                {s.hours && ` · ${s.hours}`}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {more.length > 0 && (
        <section className="card m-links">
          {more.map((p) => (
            <Link key={p.path} to={p.path}>
              <p.icon size={18} />
              <span>{p.label}</span>
              <ChevronRight size={16} />
            </Link>
          ))}
        </section>
      )}
      <button className="btn block m-logout" onClick={logout}>
        <LogOut size={15} />
        退出登录
      </button>
    </div>
  );
}
