import {
  type ComponentType,
  lazy,
  type ReactNode,
  type PointerEvent as RPointerEvent,
  Suspense,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  type Location,
  Navigate,
  NavigationType,
  Route,
  Routes,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router-dom';
import { tokenStore } from '../api/client';
import { ServiceLazySkeleton, StackBackContext } from '../components';
import { SERVICES } from '../services';
import ServiceHost from '../shell/ServiceHost';
import Chat from './Chat';
import { Community, Opc } from './Community';
import { Parcels } from './More';
import { Mine, Services, TabBar, Tickets } from './Pages';
import { loadResidentPages, reduceServiceMotion } from './serviceNavigation';

const ResidentPages = lazy(loadResidentPages);

/**
 * 统一 iOS 推拉导航栈（覆盖管家 / 服务 / 社区 / OPC / 我的五格标签，以及全部 /demo/* 与 /s/* 多级子页）：
 * - 五个一级标签页之间原地秒切并持久保留滚动位置；
 * - 任何二级、三级子页（快递、工单、我的家人、家庭守护、颗粒度授权、家庭私档、共享相册、回忆录等）
 *   从右侧 100% 推入（0.5s cubic-bezier(0.32, 0.72, 0, 1)），底页同步左移 -28% 并叠加 0.1 遮罩；
 * - 每一层子页冻结自身的 Location 快照，推入下一层或右滑退出时底页与退出页内容绝不跳变；
 * - 左边缘 18px 1:1 跟手右滑（Apple 0.998 惯性投射）与顶栏毛玻璃圆形返回钮逐级出栈。
 */

const TAB_PAGES = { svc: Services, community: Community, opc: Opc, mine: Mine } satisfies Record<string, ComponentType>;
const DEMO_SUB_PAGES = { parcels: Parcels, tickets: Tickets } satisfies Record<
  string,
  ComponentType<{ back: () => void }>
>;
type TabKey = keyof typeof TAB_PAGES;
type SubKey = keyof typeof DEMO_SUB_PAGES | `sub:${string}`;
type PageKey = TabKey | SubKey;

const isSub = (k: PageKey | null): k is SubKey => k !== null && (k in DEMO_SUB_PAGES || k.startsWith('sub:'));

const TAB_INDEX: Record<TabKey, number> = { svc: 0, community: 1, opc: 3, mine: 4 };
const HOME_INDEX = 2;
const SERVICE_DIRS = new Set(SERVICES.map((s) => s.dir));

/** 旧 /s/{bind,elder,inbox} 地址平滑归一到 /demo/{account,elder,inbox}，避免卸载导航栈 */
function canonicalPath(pathname: string): string {
  if (/^\/s\/bind(\/|$)/.test(pathname)) return `/demo/account${pathname.slice('/s/bind'.length)}`;
  if (/^\/s\/elder(\/|$)/.test(pathname)) return `/demo/elder${pathname.slice('/s/elder'.length)}`;
  if (/^\/s\/inbox(\/|$)/.test(pathname)) return `/demo/inbox${pathname.slice('/s/inbox'.length)}`;
  return pathname;
}

function cleanPath(pathname: string): string {
  return canonicalPath(pathname).replace(/\/+$/, '') || '/';
}

function pageOf(pathname: string): PageKey | null | undefined {
  const clean = cleanPath(pathname);
  if (clean === '/demo') return null;
  const demoRest = clean.startsWith('/demo/') ? clean.slice('/demo/'.length) : null;
  if (demoRest !== null) {
    if (demoRest in TAB_PAGES) return demoRest as TabKey;
    if (demoRest in DEMO_SUB_PAGES) return demoRest as keyof typeof DEMO_SUB_PAGES;
    if (/^(account|elder|inbox)(\/|$)/.test(demoRest)) return `sub:${clean}`;
    return undefined;
  }
  const svcMatch = clean.match(/^\/s\/([a-z0-9-]+)(\/|$)/);
  if (svcMatch && SERVICE_DIRS.has(svcMatch[1])) {
    return `sub:${clean}`;
  }
  return undefined;
}

/** 直接打开深层链接（栈内无底页）时的层级回退地址 */
function logicalParent(pathname: string): string {
  const clean = cleanPath(pathname);
  if (clean === '/demo/parcels') return '/demo/';
  if (clean === '/demo/tickets') return '/demo/mine';
  if (clean.startsWith('/demo/inbox/')) return '/demo/inbox/';
  if (clean === '/demo/inbox') return '/demo/mine';
  if (clean.startsWith('/demo/account')) {
    return tokenStore.get() ? '/demo/mine' : '/demo/account/login';
  }
  if (clean.startsWith('/demo/elder')) {
    if (clean.startsWith('/demo/elder/care/')) return '/demo/elder/care';
    if (clean === '/demo/elder/care') return '/demo/elder/family';
    if (/^\/demo\/elder\/elder\/[^/]+\/away$/.test(clean)) return clean.replace(/\/away$/, '');
    if (/^\/demo\/elder\/(elder|alert)\/[^/]+$/.test(clean)) return '/demo/elder/';
    return '/demo/mine';
  }
  const svc = clean.match(/^\/s\/([a-z0-9-]+)(?:\/(.+))?$/);
  if (svc) {
    const [, dir, rest] = svc;
    if (!rest) return dir === 'vault' || dir === 'medication' ? '/demo/mine' : '/demo/svc';
    if (dir === 'memoir' && /^book\/[^/]+\/(preview|print)$/.test(rest)) {
      return `/s/memoir/${rest.replace(/\/(preview|print)$/, '')}`;
    }
    if (dir === 'album' && /^collections\/.+/.test(rest)) return '/s/album/collections';
    if (dir === 'album' && /^videos\/.+/.test(rest)) return '/s/album/videos';
    return `/s/${dir}/`;
  }
  return '/demo/';
}

function makeLocation(base: Location, pathname: string): Location {
  return { ...base, pathname };
}

function FrozenLocation({ location, children }: { location: Location; children: ReactNode }) {
  return (
    <UNSAFE_LocationContext.Provider value={{ location, navigationType: NavigationType.Push }}>
      <UNSAFE_RouteContext.Provider value={{ outlet: null, matches: [], isDataRoute: false }}>
        {children}
      </UNSAFE_RouteContext.Provider>
    </UNSAFE_LocationContext.Provider>
  );
}

const SLIDE_MS = 500;

interface Layer {
  id: number;
  key: PageKey;
  phase: 'pre' | 'in' | 'out';
  kept?: boolean;
  replaced?: boolean;
  fromServices?: boolean;
  location: Location;
  histIdx: number;
}

let layerSeq = 0;

function readHistIdx(): number {
  return (window.history.state as { idx?: number } | null)?.idx ?? 0;
}

export default function Stack() {
  const rawLocation = useLocation();
  const nav = useNavigate();
  const navType = useNavigationType();

  const canonPathname = canonicalPath(rawLocation.pathname);
  const canonLoc: Location =
    canonPathname === rawLocation.pathname ? rawLocation : { ...rawLocation, pathname: canonPathname };

  useEffect(() => {
    if (canonPathname !== rawLocation.pathname) {
      nav(canonPathname + rawLocation.search + rawLocation.hash, {
        replace: true,
        state: rawLocation.state,
      });
    }
  }, [canonPathname, rawLocation.pathname, rawLocation.search, rawLocation.hash, rawLocation.state, nav]);

  const key = pageOf(canonPathname);
  const [layers, setLayers] = useState<Layer[]>(() =>
    key ? [{ id: ++layerSeq, key, phase: 'in', location: canonLoc, histIdx: readHistIdx() }] : [],
  );
  const [shown, setShown] = useState<PageKey | null>(key ?? null);
  const [drag, setDrag] = useState<number | null>(null);
  const coldPopKeyRef = useRef<PageKey | null>(null);
  const stackWidth = useRef(390);

  // 路由切换：驱动推入（pre → in）、逐级退回（out）或一级标签秒切
  if (key !== undefined && key !== shown) {
    const prevShown = shown;
    const histIdx = readHistIdx();
    setShown(key);
    const current = layers.filter((l) => l.phase !== 'out' && !l.kept && !l.replaced);
    const backTo = current.findIndex((l) => l.key === key);

    if (key === null) {
      coldPopKeyRef.current = null;
      setLayers((ls) => ls.map((l) => (isSub(l.key) ? { ...l, phase: 'out' } : { ...l, kept: true })));
    } else if (isSub(prevShown) && backTo >= 0 && backTo < current.length - 1) {
      coldPopKeyRef.current = null;
      const leaving = new Set(current.slice(backTo + 1).map((l) => l.id));
      const targetId = current[backTo].id;
      setLayers((ls) =>
        ls.map((l) =>
          leaving.has(l.id) ? { ...l, phase: 'out' } : l.id === targetId ? { ...l, location: canonLoc } : l,
        ),
      );
    } else if (isSub(prevShown) && isSub(key) && coldPopKeyRef.current === key) {
      coldPopKeyRef.current = null;
      setLayers((ls) => {
        const base = ls.filter((l) => l.phase !== 'out' && !l.replaced);
        const topActive = base.at(-1);
        const underLayer: Layer = {
          id: ++layerSeq, key, phase: 'in', location: canonLoc, histIdx, fromServices: topActive?.fromServices,
        };
        if (!topActive) return [underLayer];
        return [...base.slice(0, -1), underLayer, { ...topActive, phase: 'out' }];
      });
    } else if (isSub(key)) {
      coldPopKeyRef.current = null;
      const isReplaceSub = navType === NavigationType.Replace && isSub(prevShown);
      setLayers((ls) => {
        const cleaned = ls
          .filter((l) => l.phase !== 'out' && !l.replaced)
          .map((l, idx, arr) =>
            isReplaceSub && idx === arr.length - 1 && isSub(l.key) ? { ...l, replaced: true } : l,
          );
        const fromServices = prevShown === 'svc' || cleaned.at(-1)?.fromServices;
        const phase = fromServices && reduceServiceMotion() ? 'in' : 'pre';
        return [...cleaned, { id: ++layerSeq, key, phase, location: canonLoc, histIdx, fromServices }];
      });
    } else {
      coldPopKeyRef.current = null;
      setLayers((ls) => {
        const tabs: Layer[] = ls
          .filter((l) => !isSub(l.key))
          .map((l) => (l.key === key ? { ...l, kept: false, location: canonLoc } : { ...l, kept: true }));
        if (!tabs.some((l) => l.key === key)) {
          tabs.push({ id: ++layerSeq, key, phase: 'in', location: canonLoc, histIdx });
        }
        const subs: Layer[] = ls
          .filter((l) => isSub(l.key) && !l.replaced)
          .map((l) => (l.phase === 'out' ? l : { ...l, phase: 'out' }));
        return [...tabs, ...subs];
      });
    }
  } else if (key !== undefined && key !== null && key === shown) {
    // 同一子页地址内仅 search / hash / state 更新时，原位刷新顶层快照而不触发推页动画
    const activeTop = layers.filter((l) => l.phase !== 'out' && !l.kept && !l.replaced).at(-1);
    if (
      activeTop &&
      (activeTop.location.search !== canonLoc.search ||
        activeTop.location.hash !== canonLoc.hash ||
        activeTop.location.state !== canonLoc.state)
    ) {
      setLayers((ls) => ls.map((l) => (l.id === activeTop.id ? { ...l, location: canonLoc } : l)));
    }
  }

  // pre → in：先在右侧画一帧，下一帧启动弹簧推入过渡（附 24ms 定时兜底，防止后台/节流标签页挂起 rAF）
  const preIds = layers
    .filter((l) => l.phase === 'pre')
    .map((l) => l.id)
    .join(',');
  const servicePre = layers.some((l) => l.phase === 'pre' && l.fromServices);
  useEffect(() => {
    if (!preIds) return;
    let done = false;
    const promote = () => {
      if (done) return;
      done = true;
      if (!servicePre) void document.body.offsetHeight;
      setLayers((ls) => ls.map((l) => (l.phase === 'pre' ? { ...l, phase: 'in' } : l)));
    };
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(promote);
    });
    const t = window.setTimeout(promote, servicePre ? 90 : 24);
    return () => {
      done = true;
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
      window.clearTimeout(t);
    };
  }, [preIds, servicePre]);

  // 滑出或被 replace 覆盖的旧层在动画结束后卸载
  const cleanupIds = layers
    .filter((l) => l.phase === 'out' || l.replaced)
    .map((l) => l.id)
    .join(',');
  const scrollMapRef = useRef(new Map<number, Map<HTMLElement, number>>());
  useEffect(() => {
    if (!cleanupIds) return;
    const ids = cleanupIds.split(',').map(Number);
    const t = window.setTimeout(() => {
      for (const id of ids) scrollMapRef.current.delete(id);
      setLayers((ls) => ls.filter((l) => !ids.includes(l.id)));
    }, SLIDE_MS);
    return () => window.clearTimeout(t);
  }, [cleanupIds]);

  const live = layers.filter((l) => l.phase !== 'out' && !l.kept && !l.replaced);
  const top = live.at(-1);
  const below = top && isSub(top.key) ? live.at(-2) : undefined;
  const topId = top?.id;

  useLayoutEffect(() => {
    if (topId === undefined) return;
    const saved = scrollMapRef.current.get(topId);
    if (!saved) return;
    for (const [el, topPx] of saved) {
      if (el.isConnected && Math.abs(el.scrollTop - topPx) > 1) {
        el.scrollTop = topPx;
      }
    }
  }, [topId]);

  const rememberScroll = useCallback((layerId: number, e: UIEvent<HTMLDivElement>) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    let map = scrollMapRef.current.get(layerId);
    if (!map) {
      map = new Map();
      scrollMapRef.current.set(layerId, map);
    }
    map.set(target, target.scrollTop);
  }, []);

  const goBack = useCallback(() => {
    if (below) {
      const curIdx = readHistIdx();
      const delta = below.histIdx - curIdx;
      if (delta < 0) {
        nav(delta);
      } else {
        const href = below.location.pathname + below.location.search + below.location.hash;
        nav(href, { replace: true });
      }
      return;
    }
    const parent = logicalParent(canonPathname);
    const parentKey = pageOf(parent);
    if (parentKey && isSub(parentKey)) {
      coldPopKeyRef.current = parentKey;
    }
    nav(parent, { replace: true });
  }, [below, canonPathname, nav]);

  /* ---------- 左边缘 1:1 跟手右滑退回 ---------- */
  const g = useRef<{ x: number; y: number; t: number; v: number; last: number | null; locked: boolean | null } | null>(
    null,
  );
  const down = (e: RPointerEvent) => {
    if (top?.fromServices) {
      if (!e.isPrimary || e.button !== 0) return;
      // The first event of a fast swipe can already be outside the 18 px edge.
      e.currentTarget.setPointerCapture(e.pointerId);
      stackWidth.current = e.currentTarget.parentElement?.clientWidth || window.innerWidth || 390;
    } else {
      stackWidth.current = window.innerWidth || 390;
    }
    g.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, v: 0, last: null, locked: null };
  };
  const move = (e: RPointerEvent) => {
    const s = g.current;
    if (!s || (top?.fromServices && !e.isPrimary)) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (s.locked === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.locked = dx > Math.abs(dy);
      if (!s.locked) {
        g.current = null;
        return;
      }
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    }
    const next = top?.fromServices ? Math.min(stackWidth.current, Math.max(0, dx)) : Math.max(0, dx);
    s.v = (next - (s.last ?? 0)) / Math.max(1, e.timeStamp - s.t);
    s.last = next;
    s.t = e.timeStamp;
    setDrag(next);
  };
  const up = () => {
    const s = g.current;
    g.current = null;
    if (!s?.locked || s.last === null) {
      setDrag(null);
      return;
    }
    const projected = s.last + (s.v * 0.998) / (1 - 0.998);
    setDrag(null);
    if (projected > stackWidth.current / 2) goBack();
  };

  const cancelSwipe = () => {
    g.current = null;
    setDrag(null);
  };

  if (key === undefined) return <Navigate to="/demo/" replace />;

  const dragging = drag !== null;
  const follow = drag === null ? 1 : 1 - drag / stackWidth.current;
  const subOnChat = isSub(shown) && !below;
  const covered = subOnChat ? follow : 0;
  const underShift = top?.phase === 'in' && below ? follow : 0;
  const baseTab = live.find((l) => !isSub(l.key));
  const tabKey = (isSub(shown) ? baseTab?.key : shown) as TabKey | null | undefined;
  const serviceMotion = Boolean(top?.fromServices || layers.some((l) => l.phase === 'out' && l.fromServices));

  return (
    <StackBackContext.Provider value={goBack}>
      <div
        className={`dm-base${covered > 0 ? ' under' : ''}${dragging ? ' drag' : ''}`}
        style={{ transform: covered > 0 ? `translateX(${-covered * 28}%)` : undefined }}
        inert={shown !== null}
      >
        {tokenStore.get() && <Chat />}
        <div className="dm-base-dim" style={{ opacity: covered }} />
      </div>
      {layers.map((l) => {
        const isTop = l === top;
        const isBelow = l === below;
        const liveIdx = live.indexOf(l);
        const isBuried = liveIdx >= 0 && below !== undefined && liveIdx < live.indexOf(below);
        const subLayer = isSub(l.key);
        return (
          <div
            key={l.id}
            className={`dm-layer ${l.phase}${l.kept ? ' kept' : ''}${subLayer ? ' sub' : ''}${l.fromServices || (serviceMotion && (isBelow || isTop)) ? ' service-motion' : ''}${l.key.startsWith('sub:/demo/') ? ' resident' : ''}${(isTop || isBelow) && dragging ? ' drag' : ''}`}
            style={
              isTop && dragging
                ? { transform: `translateX(${drag}px)` }
                : isBelow
                  ? { transform: `translateX(${-underShift * 28}%)` }
                  : isBuried
                    ? { transform: 'translateX(-28%)' }
                    : undefined
            }
            inert={!isTop}
            onScrollCapture={(e) => rememberScroll(l.id, e)}
          >
            <Suspense fallback={<ServiceLazySkeleton />}>
              <LayerView layer={l} back={goBack} />
            </Suspense>
            {(isBelow || (serviceMotion && isTop)) && (
              <div className="dm-base-dim" style={{ opacity: isBelow ? underShift : 0 }} />
            )}
            {isTop && subLayer && (
              <div
                className="dm-back-grab"
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={l.fromServices ? cancelSwipe : up}
                onLostPointerCapture={l.fromServices ? cancelSwipe : undefined}
              />
            )}
          </div>
        );
      })}
      {(Boolean(tokenStore.get()) || !canonPathname.startsWith('/demo/elder/duty')) && (
        <TabBar active={tabKey ? TAB_INDEX[tabKey] : HOME_INDEX} home={!tabKey && !isSub(shown)} />
      )}
    </StackBackContext.Provider>
  );
}

function LayerView({ layer, back }: { layer: Layer; back: () => void }) {
  const { key, location } = layer;
  if (key in TAB_PAGES) {
    const Tab = TAB_PAGES[key as TabKey];
    return <Tab />;
  }
  if (key in DEMO_SUB_PAGES) {
    const Sub = DEMO_SUB_PAGES[key as keyof typeof DEMO_SUB_PAGES];
    return <Sub back={back} />;
  }
  const clean = key.slice(4);
  if (clean.startsWith('/demo/')) {
    return (
      <FrozenLocation location={makeLocation(location, location.pathname)}>
        <Routes>
          <Route path="demo/*" element={<ResidentPages />} />
        </Routes>
      </FrozenLocation>
    );
  }
  const svcMatch = clean.match(/^\/s\/([a-z0-9-]+)/);
  const service = svcMatch ? SERVICES.find((s) => s.dir === svcMatch[1]) : undefined;
  if (service) {
    return (
      <FrozenLocation location={makeLocation(location, location.pathname)}>
        <Routes>
          <Route path={`s/${service.dir}/*`} element={<ServiceHost service={service} />} />
        </Routes>
      </FrozenLocation>
    );
  }
  return null;
}
