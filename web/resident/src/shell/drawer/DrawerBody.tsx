import { ChevronDown, ChevronRight, ChevronUp, LayoutGrid, MessageSquare, RotateCcw, Search, Settings, SquarePen, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { getMenu, offKeys } from '../../api/menu';
import { Emoji } from '../../components';
import { type DemoHome, demoApi, LIFE_ACTIVE, type LifeOrder } from '../../demo/api';
import { initial, type MenuState, pinnedServices, TONE } from '../../demo/ui';
import { getInbox, type InboxPage } from '../../services/inbox/api';
import {
  type ButlerConversation,
  deleteButlerSession,
  emitButlerSession,
  getActiveButlerSessionId,
  listButlerSessions,
} from './butler-sessions';

/** 抽屉「通知」里的一行：要办的事放上面，点了直接去办；左边一个裸 emoji 表示是哪类事 */
interface Notice {
  key: string;
  emoji: string;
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
  const [convs, setConvs] = useState<Loaded<ButlerConversation[]>>(null);
  const [showAllConvs, setShowAllConvs] = useState(false);
  const [deletingConv, setDeletingConv] = useState<number | null>(null);
  const activeConvId = getActiveButlerSessionId();

  const load = useCallback(() => {
    setHome(null);
    setMenu(null);
    setLife(null);
    setInbox(null);
    setConvs(null);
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
    listButlerSessions().then(
      (r) => setConvs(r.items ?? []),
      (e: unknown) => setConvs(errOf(e)),
    );
  }, []);

  const openNewConv = () => {
    emitButlerSession({ type: 'new' });
    if (atHome) close();
    else go('/demo/');
  };

  const openConv = (id: number) => {
    emitButlerSession({ type: 'open', id });
    if (atHome) close();
    else go('/demo/');
  };

  const removeConv = async (id: number) => {
    if (deletingConv === id) return;
    setDeletingConv(id);
    try {
      await deleteButlerSession(id);
      setConvs((prev) => (Array.isArray(prev) ? prev.filter((c) => c.id !== id) : prev));
      emitButlerSession({ type: 'deleted', id });
    } catch {
      // 忽略删除失败
    } finally {
      setDeletingConv(null);
    }
  };

  const reloadMenuOnly = useCallback(() => {
    setMenu(null);
    getMenu().then(
      (m) => setMenu({ off: offKeys(m) }),
      (e: unknown) => setMenu(errOf(e)),
    );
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
      emoji: '📬',
      title: `${inbox.unread} 条未读消息`,
      sub: inbox.items.find((m) => !m.read)?.title ?? '点开看看',
      dot: true,
      go: () => go('/demo/inbox/'),
    });
  if (inbox && 'error' in inbox)
    notices.push({
      key: 'inbox-error',
      emoji: '📬',
      title: '消息没读出来，点一下重试',
      sub: inbox.error,
      go: load,
    });
  if (me) {
    if (me.open_tickets > 0)
      notices.push({
        key: 'tickets',
        emoji: '🔧',
        title: `${me.open_tickets} 张报修在处理`,
        sub: '看师傅进度',
        dot: true,
        go: () => go('/demo/tickets'),
      });
    if (life && 'active' in life && life.active.length > 0)
      notices.push({
        key: 'life',
        emoji: '🧹',
        title: `${life.active.length} 单上门服务进行中`,
        sub: `${life.active[0].service} · ${life.active[0].status_text}`,
        dot: true,
        go: () => go('/s/life/orders'),
      });
    if (life && 'error' in life)
      notices.push({
        key: 'life-error',
        emoji: '🧹',
        title: '上门服务订单没读出来，点一下重试',
        sub: life.error,
        go: load,
      });
    if (me.parcels.length > 0)
      notices.push({
        key: 'parcels',
        emoji: '📦',
        title: `${me.parcels.length} 件快递到驿站`,
        sub: `${me.parcels[0].carrier} · 取件码 ${me.parcels[0].pickup_code}`,
        go: () => go('/demo/parcels'),
      });
    for (const n of me.notices)
      notices.push({
        key: `n${n.id}`,
        emoji: '📢',
        title: n.title,
        sub: n.kind === 'activity' ? '社区活动 · 点开查看' : '社区通知 · 点开查看',
        go: () => go(n.kind === 'activity' ? '/s/gov/volunteer' : '/s/gov/notices'),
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
              <Emoji e={n.emoji} size={21} />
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
            <i className="sk" style={{ width: 21, height: 21, borderRadius: 6, flex: 'none' }} />
            <span className="gd-dn-t">
              <i className="sk" style={{ width: '64%', height: 14 }} />
              <i className="sk" style={{ width: '40%', height: 11, marginTop: 7 }} />
            </span>
          </div>
        ))
      )}

      <div className="gd-dg gd-conv-head">
        <b>最近对话</b>
        <button type="button" className="gd-new-conv-pill" onClick={openNewConv}>
          <SquarePen size={13} strokeWidth={2.2} />
          新对话
        </button>
      </div>
      {convs && !Array.isArray(convs) ? (
        <button className="gd-dn" onClick={load}>
          <span className="gd-dn-i">
            <RotateCcw size={18} strokeWidth={1.7} />
          </span>
          <span className="gd-dn-t">
            <b>对话记录加载失败，点一下重试</b>
            <small>{convs.error}</small>
          </span>
        </button>
      ) : Array.isArray(convs) ? (
        convs.length > 0 ? (
          <div className="gd-conv-card">
            {(showAllConvs ? convs : convs.slice(0, 5)).map((c) => {
              const isOn = atHome && activeConvId === c.id;
              return (
                <div key={c.id} className={`gd-conv-item${isOn ? ' is-on' : ''}`}>
                  <button type="button" className="gd-conv-main" onClick={() => openConv(c.id)}>
                    <span className="gd-conv-ico" aria-hidden="true">
                      <MessageSquare size={14} strokeWidth={2} />
                    </span>
                    <span className="gd-conv-title">{c.title || '新会话'}</span>
                  </button>
                  <button
                    type="button"
                    className="gd-conv-del"
                    aria-label={`删除对话 ${c.title || '新会话'}`}
                    disabled={deletingConv === c.id}
                    onClick={() => void removeConv(c.id)}
                  >
                    <X size={13} strokeWidth={2.2} />
                  </button>
                </div>
              );
            })}
            {convs.length > 5 && (
              <button
                type="button"
                className="gd-conv-more"
                onClick={() => setShowAllConvs((v) => !v)}
              >
                {showAllConvs ? (
                  <>
                    收起 <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    展开全部 ({convs.length}) <ChevronDown size={14} />
                  </>
                )}
              </button>
            )}
          </div>
        ) : (
          <div className="gd-conv-empty">
            <span>还没有历史对话</span>
            <button type="button" onClick={openNewConv}>
              去聊一句
            </button>
          </div>
        )
      ) : (
        <div className="gd-conv-card">
          {[0, 1, 2].map((i) => (
            <div key={i} className="gd-conv-item" role="status" aria-label="加载中">
              <div className="gd-conv-main">
                <i className="sk" style={{ width: 26, height: 26, borderRadius: 9, flex: 'none' }} />
                <i className="sk" style={{ width: i === 1 ? '56%' : '72%', height: 14 }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="gd-dg">
        <b>常用应用</b>
      </div>
      {menu && 'error' in menu ? (
        <button className="gd-dn" onClick={reloadMenuOnly}>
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
            <Emoji e={s.emoji} size={17} tile={30} color={s.color} />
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
      <button className="gd-da" onClick={() => go('/s/vault/ledger')}>
        <Emoji e="🔐" size={17} tile={30} color={TONE.indigo} />
        隐私透明账本
        <ChevronRight size={16} className="gd-chev" />
      </button>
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
