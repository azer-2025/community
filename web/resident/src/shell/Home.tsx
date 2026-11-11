import { Bell, Calendar, FileText, MessageCircle, Mic, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTitle } from '../components';
import { groupServices, visibleServices } from '../services';
import { InboxBell } from '../services/inbox/Bell';
import { useSession } from './session';

const QUICK = [
  { to: '/repair', label: '报修', icon: Wrench },
  { to: '/tickets', label: '查进度', icon: FileText },
  { to: '/notices', label: '社区通知', icon: Bell },
  { to: '/acts', label: '活动报名', icon: Calendar },
];

function greeting(hour: number) {
  if (hour >= 5 && hour < 11) return '上午好';
  if (hour >= 11 && hour < 13) return '中午好';
  if (hour >= 13 && hour < 18) return '下午好';
  return '晚上好';
}

/** 首页（B2-36）：管家输入框、4 个固定入口、按分组排的服务宫格（原型 B1-08、B1-32）。 */
export default function Home() {
  useTitle('汉阳澍社区');
  const { kids } = useSession();
  const groups = groupServices(visibleServices(kids));
  return (
    <div className="r-scroll">
      <div className="home-head">
        {!kids && <InboxBell />}
        <p>{kids ? '儿童模式' : '汉阳澍社区'}</p>
        <h2>{greeting(new Date().getHours())}</h2>
        {kids && (
          <p className="home-kids">这台手机现在给孩子用，只能打开下面的服务。家长要退出，在成长伙伴页面最下面。</p>
        )}
      </div>
      {!kids && (
        <>
          <Link to="/chat" className="home-ask">
            <MessageCircle size={24} strokeWidth={1.8} />
            <span>遇到什么事，跟管家说</span>
            <i>
              <Mic size={20} strokeWidth={1.8} />
            </i>
          </Link>
          <div className="home-quick">
            {QUICK.map((q) => (
              <Link key={q.to} to={q.to}>
                <q.icon size={26} strokeWidth={1.8} />
                {q.label}
              </Link>
            ))}
          </div>
        </>
      )}
      {groups.map((g) => (
        <section key={g.key} className="home-group">
          <h3>{g.label}</h3>
          <div className="home-svcs">
            {g.items.map((s) => (
              <Link key={s.dir} to={s.path} className="home-svc">
                <i style={{ background: s.color }}>
                  <s.icon size={25} strokeWidth={1.8} />
                </i>
                {s.name}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
