import {
  ChevronRight,
  Inbox,
  LayoutGrid,
  Megaphone,
  Package,
  RotateCcw,
  Search,
  Settings,
  ShoppingBasket,
  Wrench,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { getMenu, offKeys } from '../../api/menu';
import { type DemoHome, demoApi, LIFE_ACTIVE, type LifeOrder } from '../../demo/api';
import { initial, type MenuState, pinnedServices, tone } from '../../demo/ui';
import { getInbox, type InboxPage } from '../../services/inbox/api';

/** 抽屉「通知」里的一行：要办的事放上面，点了直接去办 */
interface Notice {
  key: string;
  icon: ReactNode;
  title: string;
  sub: string;
  dot?: boolean;
  go?: () => void;
}

type Loaded<T> = T | { error: string } | null;
const errOf = (e: unknown) => ({ error: e instanceof ApiError ? e.message : String(e) });

/**
 * 全局侧边栏的内容（D-142）：搜索、澍智管家、通知（未读消息、报修、上门服务、快递、社区通知活动）、常用应用、我的。
 * 每次拉开（手指一开始拉就算）都重新读一遍（物业派单、快递到站、运营后台停发服务都会变），读的时候画本栏的骨架，读不出来说清楚、能重试。
 */
export default function DrawerBody({ open, close }: { open: boolean; close: () => void }) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [home, setHome] = useState<Loaded<DemoHome>>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [life, setLife] = useState<Loaded<{ active: LifeOrder[] }>>(null);
  const [inbox, setInbox] = useState<Loaded<InboxPage>>(null);

  const load = useCallback(() => {
    demoApi.home().then(setHome, (e: unknown) => setHome(errOf(e)));
    getMenu().then(
      (m) => setMenu({ off: offKeys(m) }),
      (e: unknown) => setMenu(errOf(e)),
    );
    demoApi.lifeOrders().then(
      (r) => setLife({ active: r.items.filter((o) => LIFE_ACTIVE.has(o.status)) }),
      (e: unknown) => setLife(errOf(e)),
    );
    getInbox().then(setInbox, (e: unknown) => setInbox(errOf(e)));
  }, []);
  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // 抽屉合上和新页推进来同时发生，不等
  const go = (to: string, state?: unknown) => {
    close();
    nav(to, state ? { state } : undefined);
  };
  const atHome = pathname === '/demo/' || pathname === '/demo';
  const me = home && 'name' in home ? home : null;

  const notices: Notice[] = [];
  if (inbox && 'items' in inbox && inbox.unread > 0)
    notices.push({
      key: 'inbox',
      icon: <Inbox size={20} strokeWidth={1.7} />,
      title: `${inbox.unread} 条未读消息`,
      sub: inbox.items.find((m) => !m.read)?.title ?? '点开看看',
      dot: true,
      go: () => go('/s/inbox/'),
    });
  if (inbox && 'error' in inbox)
    notices.push({
      key: 'inbox-error',
      icon: <Inbox size={20} strokeWidth={1.7} />,
      title: '消息没读出来',
      sub: inbox.error,
    });
  if (me) {
    if (me.open_tickets > 0)
      notices.push({
        key: 'tickets',
        icon: <Wrench size={20} strokeWidth={1.7} />,
        title: `${me.open_tickets} 张报修在处理`,
        sub: '看师傅进度',
        dot: true,
        go: () => go('/demo/tickets'),
      });
    if (life && 'active' in life && life.active.length > 0)
      notices.push({
        key: 'life',
        icon: <ShoppingBasket size={20} strokeWidth={1.7} />,
        title: `${life.active.length} 单上门服务进行中`,
        sub: `${life.active[0].service} · ${life.active[0].status_text}`,
        dot: true,
        go: () => go('/s/life/orders'),
      });
    if (life && 'error' in life)
      notices.push({
        key: 'life-error',
        icon: <ShoppingBasket size={20} strokeWidth={1.7} />,
        title: '上门服务订单没读出来',
        sub: life.error,
      });
    if (me.parcels.length > 0)
      notices.push({
        key: 'parcels',
        icon: <Package size={20} strokeWidth={1.7} />,
        title: `${me.parcels.length} 件快递到驿站`,
        sub: `${me.parcels[0].carrier} · 取件码 ${me.parcels[0].pickup_code}`,
        go: () => go('/demo/parcels'),
      });
    for (const n of me.notices)
      notices.push({
        key: `n${n.id}`,
        icon: <Megaphone size={20} strokeWidth={1.7} />,
        title: n.title,
        sub: n.kind === 'activity' ? '社区活动' : '社区通知',
      });
  }

  return (
    <div className="gd-body">
      <div className="gd-srch">
        <Search size={17} />
        搜索服务、聊天记录
      </div>
      <button className={`gd-nv${atHome ? ' on' : ''}`} onClick={() => (atHome ? close() : go('/demo/'))}>
        <span className="gd-nv-i">✦</span>
        澍智管家
      </button>

      <div className="gd-dg">
        <b>通知</b>
        {me && <span>{notices.length} 条</span>}
      </div>
      {home && 'error' in home ? (
        <button className="gd-dn" onClick={load}>
          <span className="gd-dn-i">
            <RotateCcw size={20} strokeWidth={1.7} />
          </span>
          <span className="gd-dn-t">
            <b>通知没读出来，点一下重试</b>
            <small>{home.error}</small>
          </span>
        </button>
      ) : me ? (
        notices.length > 0 ? (
          notices.map((n) => (
            <button key={n.key} className="gd-dn" onClick={n.go} disabled={!n.go}>
              <span className="gd-dn-i">{n.icon}</span>
              <span className="gd-dn-t">
                <b>{n.title}</b>
                <small>{n.sub}</small>
              </span>
              {n.dot && <span className="gd-dot" />}
            </button>
          ))
        ) : (
          <p className="gd-empty">没有新通知</p>
        )
      ) : (
        // 通知还没读回来：和通知行同样的图标位、两行字
        [0, 1, 2].map((i) => (
          <div key={i} className="gd-dn" role="status" aria-label="加载中">
            <i className="sk" style={{ width: 22, height: 22, borderRadius: 6, flex: 'none' }} />
            <span className="gd-dn-t">
              <i className="sk" style={{ width: '64%', height: 14 }} />
              <i className="sk" style={{ width: '40%', height: 11, marginTop: 7 }} />
            </span>
          </div>
        ))
      )}

      <div className="gd-dg">
        <b>常用应用</b>
      </div>
      {menu && 'error' in menu ? (
        <button className="gd-dn" onClick={load}>
          <span className="gd-dn-i">
            <RotateCcw size={20} strokeWidth={1.7} />
          </span>
          <span className="gd-dn-t">
            <b>服务菜单没读出来，点一下重试</b>
            <small>{menu.error}</small>
          </span>
        </button>
      ) : menu ? (
        pinnedServices(menu).map((s) => (
          <button key={s.key} className="gd-da" onClick={() => go(s.to)}>
            <span className="gd-c" style={tone(s.color)}>
              <s.icon size={21} strokeWidth={1.7} />
            </span>
            {s.name}
          </button>
        ))
      ) : (
        // 菜单还没读回来：和应用行同样的图标、一行名字
        [0, 1, 2, 3].map((i) => (
          <div key={i} className="gd-da" role="status" aria-label="加载中">
            <i className="sk" style={{ width: 21, height: 21, borderRadius: 6, flex: 'none' }} />
            <i className="sk" style={{ width: 72, height: 15 }} />
          </div>
        ))
      )}
      <button className="gd-da" onClick={() => go('/demo/svc')}>
        <span>
          <LayoutGrid size={21} strokeWidth={1.7} />
        </span>
        全部服务
        <ChevronRight size={16} className="gd-chev" />
      </button>

      <div className="gd-pad" />
      <div className="gd-foot">
        <button className="gd-who" onClick={() => go('/demo/mine')}>
          {me ? <span className="gd-av">{initial(me.name)}</span> : <i className="sk gd-av" />}
          <span>
            {me ? <b>{me.name}</b> : <i className="sk" style={{ width: 56, height: 16, marginBottom: 4 }} />}
            <small>积分 1,280 · 我的</small>
          </span>
        </button>
        <button className="gd-set" aria-label="设置" onClick={() => go('/demo/mine', { settings: true })}>
          <Settings size={18} />
        </button>
      </div>
    </div>
  );
}
