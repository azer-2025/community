import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Folder,
  FolderOpen,
  Home,
  LayoutGrid,
  Pin,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { getMenu, offKeys } from '../../api/menu';
import { Emoji } from '../../components';
import { type DemoHome, demoApi, LIFE_ACTIVE, type LifeOrder } from '../../demo/api';
import { initial, type MenuState, pinnedServices, TONE } from '../../demo/ui';
import {
  newVoiceSessionId,
  readVoiceSessions,
  useVoiceResidentId,
  type VoiceSession,
} from '../../services/album/voiceHistory';
import { getTurns as getCompanionTurns } from '../../services/companion/api';
import { getChats as getHealthChats, type Chat as HealthChat } from '../../services/health/api';
import { getInbox, type InboxPage } from '../../services/inbox/api';
import {
  emitServiceAiAction,
  listAllServiceAiSessions,
  resolveServiceAiMeta,
  SERVICE_AI_EVENT,
  type ServiceAiSession,
} from '../ai-dock/service-ai-store';
import {
  type ButlerConversation,
  deleteButlerSession,
  emitButlerSession,
  getActiveButlerSessionId,
  getPinnedButlerIds,
  listButlerSessions,
  togglePinnedButlerId,
} from './butler-sessions';

interface ProjectSessionItem {
  id: string;
  title: string;
  to: string;
  serviceSessionId?: string;
}

interface ProjectFolder {
  key: string;
  name: string;
  active: boolean;
  newTo: string;
  newServiceKey?: string;
  items: ProjectSessionItem[];
}

/** 抽屉「通知」里的一行：要办的事放上面，点了直接去办；左边一个裸 emoji 表示是哪类事 */
interface Notice {
  key: string;
  emoji: string;
  title: string;
  sub: string;
  dot?: boolean;
  go?: () => void;
}

const CONV_BADGE_TONES = [
  { border: '#d96b38', bg: '#fff4ee' },
  { border: '#e04894', bg: '#fff0f7' },
  { border: '#2e9e66', bg: '#eefaf3' },
  { border: '#6c8eef', bg: '#f0f5ff' },
  { border: '#c4962c', bg: '#fdf8eb' },
  { border: '#8b5cf6', bg: '#f5f2ff' },
] as const;

function convGroupLabel(iso: string | undefined): string {
  if (!iso) return '更早';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '更早';
  const now = new Date();
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return '今天';
  }
  return `${d.getFullYear()}`;
}

type Loaded<T> = T | { error: string } | null;
const errOf = (e: unknown) => ({ error: e instanceof ApiError ? e.message : String(e) });

/**
 * 全局侧边栏的内容（D-142）：搜索、澍智管家、通知（未读消息、报修、上门服务、快递、社区通知活动）、常用应用、我的。
 * 每次拉开（手指一开始拉就算）都重新读一遍（物业派单、快递到站、运营后台停发服务都会变），读的时候画本栏的骨架，读不出来说清楚、能重试。
 */
export default function DrawerBody({
  open,
  close,
  onSearchModeChange,
}: {
  open: boolean;
  close: () => void;
  onSearchModeChange?: (active: boolean) => void;
}) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [home, setHome] = useState<Loaded<DemoHome>>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [life, setLife] = useState<Loaded<{ active: LifeOrder[] }>>(null);
  const [inbox, setInbox] = useState<Loaded<InboxPage>>(null);
  const [convs, setConvs] = useState<Loaded<ButlerConversation[]>>(null);
  const [albumSessions, setAlbumSessions] = useState<VoiceSession[]>([]);
  const [serviceAiSessions, setServiceAiSessions] = useState<ServiceAiSession[]>(() => listAllServiceAiSessions());
  const [healthChats, setHealthChats] = useState<HealthChat[]>([]);
  const [companionTopics, setCompanionTopics] = useState<ProjectSessionItem[]>([]);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [showAllConvs, setShowAllConvs] = useState(false);
  const [deletingConv, setDeletingConv] = useState<number | null>(null);
  const [pinnedIds, setPinnedIds] = useState<number[]>(() => getPinnedButlerIds());
  const [menuConvId, setMenuConvId] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pullY, setPullY] = useState(0);
  const [pullUpY, setPullUpY] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pullStartRef = useRef<{ y: number; edge: 'top' | 'bottom' | 'both' } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);
  const activeConvId = getActiveButlerSessionId();
  const voiceResidentId = useVoiceResidentId();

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
    getHealthChats()
      .then((list) => setHealthChats(Array.isArray(list) ? list : []))
      .catch(() => setHealthChats([]));
    getCompanionTurns()
      .then((msgs) => {
        const userMsgs = (Array.isArray(msgs) ? msgs : [])
          .filter((m) => m.role === 'elder' && m.text?.trim())
          .slice(-3)
          .reverse();
        setCompanionTopics(
          userMsgs.map((m) => ({
            id: `cp-${m.id}`,
            title: m.text.trim(),
            to: '/s/companion/',
          })),
        );
      })
      .catch(() => setCompanionTopics([]));
  }, []);

  useEffect(() => {
    if (open) {
      setAlbumSessions(readVoiceSessions(voiceResidentId));
      setServiceAiSessions(listAllServiceAiSessions());
    }
  }, [open, voiceResidentId]);

  useEffect(() => {
    const onUpdated = () => setServiceAiSessions(listAllServiceAiSessions());
    window.addEventListener(SERVICE_AI_EVENT, onUpdated);
    return () => window.removeEventListener(SERVICE_AI_EVENT, onUpdated);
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
      setPinnedIds((prev) => prev.filter((x) => x !== id));
      setMenuConvId((cur) => (cur === id ? null : cur));
      emitButlerSession({ type: 'deleted', id });
    } catch {
      // 忽略删除失败
    } finally {
      setDeletingConv(null);
    }
  };

  const togglePin = (id: number) => {
    setPinnedIds(togglePinnedButlerId(id));
    setMenuConvId(null);
  };

  const startHold = (id: number) => {
    holdTriggeredRef.current = false;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      holdTriggeredRef.current = true;
      setMenuConvId((cur) => (cur === id ? null : id));
    }, 380);
  };

  const cancelHold = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const enterSearch = useCallback(() => {
    setPullY(0);
    setPullUpY(0);
    setSearchOpen(true);
    onSearchModeChange?.(true);
    window.setTimeout(() => searchInputRef.current?.focus(), 90);
  }, [onSearchModeChange]);

  const exitSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setPullY(0);
    setPullUpY(0);
    onSearchModeChange?.(false);
    searchInputRef.current?.blur();
  }, [onSearchModeChange]);

  const toggleSearch = () => {
    if (searchOpen) exitSearch();
    else enterSearch();
  };

  useEffect(() => {
    if (!open && searchOpen) {
      setSearchOpen(false);
      setSearchQuery('');
      setPullY(0);
      setPullUpY(0);
      onSearchModeChange?.(false);
    }
  }, [open, searchOpen, onSearchModeChange]);

  const handlePullStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (searchOpen || e.touches.length !== 1) return;
    const scroller = bodyRef.current;
    if (!scroller) return;
    const atTop = scroller.scrollTop <= 1;
    const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    if (!atTop && !atBottom) return;
    pullStartRef.current = {
      y: e.touches[0].clientY,
      edge: atTop && atBottom ? 'both' : atTop ? 'top' : 'bottom',
    };
  };

  const handlePullMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = pullStartRef.current;
    if (!st || searchOpen || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - st.y;
    if (dy > 0 && (st.edge === 'top' || st.edge === 'both')) {
      setPullY(Math.min(72, dy * 0.48));
      if (pullUpY !== 0) setPullUpY(0);
    } else if (dy < 0 && (st.edge === 'bottom' || st.edge === 'both')) {
      setPullUpY(Math.min(72, -dy * 0.48));
      if (pullY !== 0) setPullY(0);
    } else {
      if (pullY !== 0) setPullY(0);
      if (pullUpY !== 0) setPullUpY(0);
    }
  };

  const handlePullEnd = () => {
    const st = pullStartRef.current;
    pullStartRef.current = null;
    if (!st) return;
    if (pullY >= 40 || pullUpY >= 40) {
      enterSearch();
    } else {
      setPullY(0);
      setPullUpY(0);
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

  const q = searchQuery.trim().toLowerCase();

  const projectFolders = useMemo(() => {
    const map = new Map<string, ProjectFolder>();
    const inAlbum = pathname.startsWith('/s/album');
    const inHealth = pathname.startsWith('/s/health') && !pathname.startsWith('/s/health-archive');
    const inCompanion = pathname.startsWith('/s/companion');
    const curMeta = resolveServiceAiMeta(pathname);

    const albumItems: ProjectSessionItem[] = albumSessions.map((s) => ({
      id: `album-${s.id}`,
      title: s.messages.find((m) => m.role === 'user')?.text || '相册语音对话',
      to: `/s/album/?voice=${s.id}`,
    }));
    if (inAlbum || albumItems.length > 0) {
      map.set('album', {
        key: 'album',
        name: 'AI 相册',
        active: inAlbum,
        newTo: `/s/album/?voice=${newVoiceSessionId()}`,
        items: albumItems,
      });
    }

    const healthItems: ProjectSessionItem[] = healthChats.map((c) => ({
      id: `health-${c.id}`,
      title: c.title || '健康问诊',
      to: '/s/health/records',
    }));
    if (inHealth || healthItems.length > 0) {
      map.set('health', {
        key: 'health',
        name: 'AI 问诊',
        active: inHealth,
        newTo: '/s/health/ask',
        items: healthItems,
      });
    }

    if (inCompanion || companionTopics.length > 0) {
      map.set('companion', {
        key: 'companion',
        name: 'AI 伴侣',
        active: inCompanion,
        newTo: '/s/companion/',
        items: companionTopics,
      });
    }

    // 合并所有服务页底部 AI 框产生的项目会话（按服务名自动归类为项目文件夹）
    for (const s of serviceAiSessions) {
      const existing = map.get(s.serviceKey);
      const item: ProjectSessionItem = {
        id: s.id,
        title: s.title,
        to: s.path,
        serviceSessionId: s.id,
      };
      if (existing) {
        if (!existing.items.some((x) => x.id === item.id)) existing.items.push(item);
      } else {
        map.set(s.serviceKey, {
          key: s.serviceKey,
          name: s.serviceName,
          active: curMeta?.key === s.serviceKey,
          newTo: s.path,
          newServiceKey: s.serviceKey,
          items: [item],
        });
      }
    }

    // 如果当前正处于某个支持全局 AI 框的服务页且尚未有历史会话，也自动置顶展示该项目文件夹
    if (curMeta && !map.has(curMeta.key)) {
      map.set(curMeta.key, {
        key: curMeta.key,
        name: curMeta.name,
        active: true,
        newTo: pathname,
        newServiceKey: curMeta.key,
        items: [],
      });
    }

    const folders = Array.from(map.values());
    // 当前所在服务的项目文件夹自动置顶
    folders.sort((a, b) => Number(b.active) - Number(a.active));

    if (!q) return folders;
    return folders
      .map((f) => ({
        ...f,
        items: f.name.toLowerCase().includes(q) ? f.items : f.items.filter((it) => it.title.toLowerCase().includes(q)),
      }))
      .filter((f) => f.name.toLowerCase().includes(q) || f.items.length > 0);
  }, [pathname, albumSessions, serviceAiSessions, healthChats, companionTopics, q]);

  const filteredConvs = Array.isArray(convs)
    ? q
      ? convs.filter((c) => (c.title || '新会话').toLowerCase().includes(q))
      : convs
    : null;
  const pinnedConvs = filteredConvs ? filteredConvs.filter((c) => pinnedIds.includes(c.id)) : [];
  const normalConvs = filteredConvs ? filteredConvs.filter((c) => !pinnedIds.includes(c.id)) : [];
  const visibleNormalConvs = showAllConvs || q ? normalConvs : normalConvs.slice(0, 8);
  const groupedNormalConvs = useMemo(() => {
    const map = new Map<string, ButlerConversation[]>();
    for (const c of visibleNormalConvs) {
      const label = convGroupLabel(c.updated_at || c.created_at);
      const bucket = map.get(label);
      if (bucket) bucket.push(c);
      else map.set(label, [c]);
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }));
  }, [visibleNormalConvs]);

  const renderConvRow = (c: ButlerConversation, pinned: boolean) => {
    const isOn = atHome && activeConvId === c.id;
    const menuOpen = menuConvId === c.id;
    const tone = CONV_BADGE_TONES[Math.abs(c.id) % CONV_BADGE_TONES.length];
    return (
      <div key={c.id} className={`gd-chat-row${isOn ? ' is-on' : ''}`}>
        <button
          type="button"
          className="gd-chat-item"
          onPointerDown={() => startHold(c.id)}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuConvId((cur) => (cur === c.id ? null : c.id));
          }}
          onClick={() => {
            if (holdTriggeredRef.current) {
              holdTriggeredRef.current = false;
              return;
            }
            if (menuOpen) {
              setMenuConvId(null);
              return;
            }
            openConv(c.id);
          }}
        >
          <span
            className="gd-chat-badge"
            style={{ borderColor: tone.border, background: tone.bg }}
            aria-hidden="true"
          />
          <span className="gd-chat-title">{c.title || '新会话'}</span>
        </button>
        {menuOpen && (
          <div className="gd-chat-actions">
            <button type="button" onClick={() => togglePin(c.id)}>
              <Pin size={13} strokeWidth={2.1} />
              {pinned ? '取消置顶' : '置顶'}
            </button>
            <button
              type="button"
              className="is-del"
              disabled={deletingConv === c.id}
              onClick={() => void removeConv(c.id)}
            >
              <Trash2 size={13} strokeWidth={2.1} />
              删除
            </button>
            <button type="button" aria-label="收起操作" onClick={() => setMenuConvId(null)}>
              <X size={13} strokeWidth={2.1} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const pullProgress = Math.min(1, pullY / 42);
  const chevronBend = 4 + pullProgress * 5.5;
  const pullUpProgress = Math.min(1, pullUpY / 42);
  const chevronUpBend = 9.5 - pullUpProgress * 5.5;

  return (
    <div className={`gd-shell${searchOpen ? ' is-search-open' : ''}`}>
      {/* 顶部栏：常态左品牌 + 右圆形放大镜；进入搜索时放大镜向左形变展开为全宽搜索胶囊 */}
      <header className="gd-head">
        <span className="gd-brand" aria-hidden={searchOpen}>
          <span className="gd-brand-mark" />
          <span>灵邻</span>
        </span>
        <div className={`gd-morph-srch${searchOpen ? ' is-open' : ''}`}>
          <button
            type="button"
            className="gd-morph-trigger"
            aria-label={searchOpen ? '搜索图标' : '搜索聊天记录'}
            tabIndex={searchOpen ? -1 : 0}
            onClick={() => {
              if (!searchOpen) enterSearch();
              else searchInputRef.current?.focus();
            }}
          >
            <Search size={17} strokeWidth={2.2} />
          </button>
          <input
            ref={searchInputRef}
            className="gd-morph-input"
            type="search"
            value={searchQuery}
            placeholder="搜索"
            tabIndex={searchOpen ? 0 : -1}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') exitSearch();
            }}
          />
          <button
            type="button"
            className="gd-morph-close"
            aria-label={searchQuery ? '清空搜索' : '退出搜索'}
            tabIndex={searchOpen ? 0 : -1}
            onClick={() => {
              if (searchQuery) {
                setSearchQuery('');
                searchInputRef.current?.focus();
              } else {
                exitSearch();
              }
            }}
          >
            <X size={12} strokeWidth={2.8} />
          </button>
        </div>
      </header>

      <div
        ref={bodyRef}
        className="gd-body"
        onTouchStart={handlePullStart}
        onTouchMove={handlePullMove}
        onTouchEnd={handlePullEnd}
        onTouchCancel={handlePullEnd}
      >
        {/* 下拉搜索指示器（1:1 复刻视频下拉渐弯 V 形微指示条） */}
        <div
          className={`gd-pull-indicator${pullY > 2 ? ' is-pulling' : ''}`}
          style={{
            height: pullY > 2 ? `${Math.round(pullY * 0.65)}px` : '0px',
            opacity: pullProgress,
          }}
          aria-hidden="true"
        >
          <svg width="36" height="14" viewBox="0 0 36 14" fill="none">
            <path
              d={`M 6 5 L 18 ${chevronBend.toFixed(1)} L 30 5`}
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        {/* 快捷导航：进入搜索时丝滑向上折叠收起，让历史列表直接贴近搜索框 */}
        <div className={`gd-search-fold${searchOpen ? ' is-folded' : ''}`} aria-hidden={searchOpen}>
          <div className="gd-search-fold-inner">
            <nav className="gd-top-nav" aria-label="快捷入口">
              <button
                type="button"
                tabIndex={searchOpen ? -1 : 0}
                className={`gd-nav-row${atHome ? ' on' : ''}`}
                onClick={() => (atHome ? close() : go('/demo/'))}
              >
                <Home size={20} strokeWidth={1.9} />
                <span>首页</span>
              </button>
              <button type="button" tabIndex={searchOpen ? -1 : 0} className="gd-nav-row" onClick={openNewConv}>
                <Sparkles size={20} strokeWidth={1.9} />
                <span>澍智管家</span>
              </button>
              <button
                type="button"
                tabIndex={searchOpen ? -1 : 0}
                className="gd-nav-row"
                onClick={() => go('/demo/svc')}
              >
                <LayoutGrid size={20} strokeWidth={1.9} />
                <span>更多</span>
              </button>
            </nav>
            <div className="gd-top-divider" />
          </div>
        </div>

        {/* 自动按 AI 服务聚合的项目文件夹（苹果 DisclosureGroup 弹簧展开/收起 + 图标/行态联动） */}
        {projectFolders.length > 0 && (
          <section className="gd-proj-sec" aria-label="AI 服务项目">
            {projectFolders.map((folder) => {
              const isCollapsed = Boolean(collapsedProjects[folder.key]) && !q;
              const isOpen = !isCollapsed;
              const isExpanded = Boolean(expandedProjects[folder.key]) || Boolean(q);
              const primaryItems = folder.items.slice(0, 3);
              const extraItems = folder.items.slice(3);
              return (
                <div
                  key={folder.key}
                  className={`gd-proj-group${folder.active ? ' is-current' : ''}${isOpen ? ' is-open' : ' is-closed'}`}
                >
                  <div className="gd-proj-head">
                    <button
                      type="button"
                      className="gd-proj-toggle"
                      aria-expanded={isOpen}
                      onClick={() => setCollapsedProjects((prev) => ({ ...prev, [folder.key]: !prev[folder.key] }))}
                    >
                      <span className="gd-proj-ico" aria-hidden="true">
                        <Folder className="gd-proj-ico-closed" size={17} strokeWidth={1.9} />
                        <FolderOpen className="gd-proj-ico-open" size={17} strokeWidth={1.95} />
                      </span>
                      <span className="gd-proj-name">{folder.name}</span>
                      {folder.items.length > 0 && <span className="gd-proj-count">{folder.items.length}</span>}
                      <ChevronRight className="gd-proj-chev" size={14} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="gd-proj-new"
                      aria-label={`在${folder.name}新建会话`}
                      onClick={() => {
                        if (folder.newServiceKey)
                          emitServiceAiAction({ type: 'new', serviceKey: folder.newServiceKey });
                        go(folder.newTo);
                      }}
                    >
                      <SquarePen size={16} strokeWidth={1.9} />
                    </button>
                  </div>
                  <div className="gd-proj-collapse" aria-hidden={!isOpen}>
                    <div className="gd-proj-collapse-inner">
                      <div className="gd-proj-items">
                        {primaryItems.length > 0 ? (
                          <>
                            {primaryItems.map((it, idx) => (
                              <button
                                key={it.id}
                                type="button"
                                tabIndex={isOpen ? 0 : -1}
                                style={{ '--i': idx } as CSSProperties}
                                className="gd-chat-item gd-proj-item"
                                onClick={() => {
                                  if (it.serviceSessionId) {
                                    emitServiceAiAction({ type: 'open', sessionId: it.serviceSessionId });
                                  }
                                  go(it.to);
                                }}
                              >
                                <span className="gd-chat-title">{it.title}</span>
                              </button>
                            ))}
                            {extraItems.length > 0 && (
                              <>
                                <div
                                  className={`gd-proj-extra${isExpanded ? ' is-more' : ''}`}
                                  aria-hidden={!isExpanded}
                                >
                                  <div className="gd-proj-extra-inner">
                                    {extraItems.map((it, idx) => (
                                      <button
                                        key={it.id}
                                        type="button"
                                        tabIndex={isOpen && isExpanded ? 0 : -1}
                                        style={{ '--i': idx } as CSSProperties}
                                        className="gd-chat-item gd-proj-item"
                                        onClick={() => {
                                          if (it.serviceSessionId) {
                                            emitServiceAiAction({ type: 'open', sessionId: it.serviceSessionId });
                                          }
                                          go(it.to);
                                        }}
                                      >
                                        <span className="gd-chat-title">{it.title}</span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                {!q && (
                                  <button
                                    type="button"
                                    tabIndex={isOpen ? 0 : -1}
                                    className="gd-chat-more gd-proj-more"
                                    onClick={() =>
                                      setExpandedProjects((prev) => ({ ...prev, [folder.key]: !prev[folder.key] }))
                                    }
                                  >
                                    {isExpanded ? (
                                      <>
                                        收起 <ChevronUp size={13} />
                                      </>
                                    ) : (
                                      <>
                                        更多 ({extraItems.length}) <ChevronDown size={13} />
                                      </>
                                    )}
                                  </button>
                                )}
                              </>
                            )}
                          </>
                        ) : (
                          <p className="gd-proj-empty">点右侧新建开始{folder.name}对话</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* 置顶 + 最近（澍智管家主聊天记录，长按可置顶/删除） */}
        {convs && !Array.isArray(convs) ? (
          <div className="gd-chat-sec">
            <div className="gd-chat-label">最近</div>
            <button className="gd-dn" onClick={load}>
              <span className="gd-dn-i">
                <RotateCcw size={18} strokeWidth={1.7} />
              </span>
              <span className="gd-dn-t">
                <b>对话记录加载失败，点一下重试</b>
                <small>{convs.error}</small>
              </span>
            </button>
          </div>
        ) : filteredConvs ? (
          <>
            {pinnedConvs.length > 0 && (
              <section className="gd-chat-sec" aria-label="置顶对话">
                <div className="gd-chat-label">置顶</div>
                <div className="gd-chat-list">{pinnedConvs.map((c) => renderConvRow(c, true))}</div>
              </section>
            )}
            {groupedNormalConvs.length > 0 ? (
              groupedNormalConvs.map((grp, gIdx) => (
                <section key={grp.label} className="gd-chat-sec" aria-label={grp.label}>
                  <div className="gd-chat-label">{grp.label}</div>
                  <div className="gd-chat-list">
                    {grp.items.map((c) => renderConvRow(c, false))}
                    {gIdx === groupedNormalConvs.length - 1 && !q && normalConvs.length > 8 && (
                      <button type="button" className="gd-chat-more" onClick={() => setShowAllConvs((v) => !v)}>
                        {showAllConvs ? (
                          <>
                            收起 <ChevronUp size={14} />
                          </>
                        ) : (
                          <>
                            展开更多 ({normalConvs.length - 8}) <ChevronDown size={14} />
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </section>
              ))
            ) : pinnedConvs.length === 0 ? (
              <section className="gd-chat-sec" aria-label="最近对话">
                <div className="gd-chat-label">今天</div>
                <p className="gd-chat-empty">{q ? '没有匹配的聊天记录' : '还没有历史聊天，点下方「新建」开始'}</p>
              </section>
            ) : null}
          </>
        ) : (
          <section className="gd-chat-sec" aria-label="加载对话">
            <div className="gd-chat-label">聊天</div>
            <div className="gd-chat-list">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="gd-chat-sk" role="status" aria-label="加载中">
                  <i className="sk" style={{ width: `${78 - i * 9}%`, height: 15 }} />
                </div>
              ))}
            </div>
          </section>
        )}

        {!searchOpen && notices.length > 0 && (
          <>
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
            ) : (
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
            )}
          </>
        )}

        {!searchOpen && (
          <>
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
            {me && (
              <button className="gd-da" onClick={() => go('/demo/mine')}>
                <span className="gd-av-mini">{initial(me.name)}</span>
                {me.name} · 我的账户
                <ChevronRight size={16} className="gd-chev" />
              </button>
            )}
          </>
        )}

        {/* 底部上拉唤起搜索指示器 */}
        <div
          className={`gd-pull-indicator is-bottom${pullUpY > 2 ? ' is-pulling' : ''}`}
          style={{
            height: pullUpY > 2 ? `${Math.round(pullUpY * 0.65)}px` : '0px',
            opacity: pullUpProgress,
          }}
          aria-hidden="true"
        >
          <svg width="36" height="14" viewBox="0 0 36 14" fill="none">
            <path
              d={`M 6 9.5 L 18 ${chevronUpBend.toFixed(1)} L 30 9.5`}
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        <div className="gd-pad-dock" />
      </div>

      {/* 底部悬浮操作胶囊：进入搜索时丝滑淡出，给搜索结果与键盘留出空间 */}
      <div className={`gd-dock-fade${searchOpen ? ' is-hidden' : ''}`} aria-hidden={searchOpen}>
        <button type="button" className="gd-dock-new" onClick={openNewConv}>
          <SquarePen size={17} strokeWidth={2.2} />
          <span>新建</span>
        </button>
        <div className="gd-dock-glass">
          <button
            type="button"
            className={searchOpen ? 'is-on' : undefined}
            aria-label="搜索聊天记录"
            onClick={toggleSearch}
          >
            <Search size={19} strokeWidth={2} />
          </button>
          <button type="button" aria-label="设置" onClick={() => go('/demo/mine', { settings: true })}>
            <Settings size={19} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}
