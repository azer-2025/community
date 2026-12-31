import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useResidentToken } from '../../api/client';
import { GlobalAiDock } from '../ai-dock/GlobalAiDock';
import { useSession } from '../session';
import './drawer.css';

/**
 * 全局侧边栏（D-142）：居民端所有业务页面（首页五个标签页、二级页、各服务页）共用这一个，
 * 宽度、滑入动画、遮罩、收起方式全都一样，不随页面变。
 *
 * - 拉开：手指在屏幕左半边按下往右滑（跟手，松手按速度决定开还是合）；首页左上角菜单按钮也能打开。
 * - 收起：往左滑、点右边露出的页面、点抽屉里任何一项跳走。
 * - 不抢页面自己的手势：输入框、画布、二级页左边缘的「返回」窄条、touch-action: none 的元素不拉；
 *   横向滚动的卡片、标签栏还能往左滚时交给它们（滚到最左再往右滑才拉抽屉）。
 * - 儿童模式、绑定房屋页没有抽屉。
 */

interface DrawerApi {
  open: () => void;
  close: () => void;
}
const DrawerCtx = createContext<DrawerApi>({ open: () => {}, close: () => {} });
export const useDrawer = () => useContext(DrawerCtx);

/** 抽屉内容（通知、常用应用、我的）单独一块，空闲时先下好，第一次拉开不用等 */
const loadBody = () => import('./DrawerBody');
const DrawerBody = lazy(loadBody);

/** 跟 iOS 推页同一条弹簧曲线 */
const SPRING = 'transform .5s cubic-bezier(.32,.72,0,1)';
/** 左半边按下才算拉抽屉 */
const LEFT_ZONE = 0.5;
/** 这些地方的横滑是页面自己的 */
const OWN_GESTURE = 'input, textarea, select, [contenteditable="true"], canvas, .dm-back-grab, [data-no-drawer]';

/** 往右滑时这块该不该让给页面：自己的手势区，或者还能往左滚的横向滚动区 */
function pageOwns(target: EventTarget | null, stop: HTMLElement): boolean {
  for (let el = target as HTMLElement | null; el && el !== stop; el = el.parentElement) {
    if (el.matches(OWN_GESTURE)) return true;
    const s = getComputedStyle(el);
    if (s.touchAction === 'none') return true;
    if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.scrollLeft > 0) return true;
  }
  return false;
}

export function DrawerProvider({ children }: { children: ReactNode }) {
  const { kids } = useSession();
  const { pathname } = useLocation();
  if (kids || pathname.startsWith('/s/vault/emergency')) return <>{children}</>;
  const enabled =
    !pathname.startsWith('/s/bind') &&
    !pathname.startsWith('/demo/account') &&
    !pathname.startsWith('/demo/elder/duty');
  return <DrawerFrame enabled={enabled}>{children}</DrawerFrame>;
}

function DrawerFrame({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const token = useResidentToken();
  const [open, setOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [drag, setDrag] = useState<number | null>(null); // 拖动中的打开程度 0～1
  /** 拉开过一次就一直挂着内容（合上时只是移到屏幕外），再拉开不用重画 */
  const [used, setUsed] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const baseWidth = Math.min(window.innerWidth * 0.84, 330);
  const fullWidth = window.innerWidth;
  const width = open && searchExpanded && drag === null ? fullWidth : baseWidth;
  const p = drag ?? (open ? 1 : 0);
  if ((open || drag !== null) && !used) setUsed(true);

  const live = useRef({ open, width: baseWidth, enabled, searchExpanded });
  live.current = { open, width: baseWidth, enabled, searchExpanded };

  const close = useCallback(() => {
    setSearchExpanded(false);
    setOpen(false);
  }, []);
  const api = useRef<DrawerApi>({
    open: () => {
      if (live.current.enabled) setOpen(true);
    },
    close: () => {
      setSearchExpanded(false);
      setOpen(false);
    },
  }).current;

  useEffect(() => {
    if (!enabled) {
      setSearchExpanded(false);
      setOpen(false);
      setDrag(null);
    }
  }, [enabled]);

  useEffect(() => {
    if (!open) setSearchExpanded(false);
  }, [open]);

  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1500));
    idle(() => void loadBody());
  }, []);

  // 手势：触摸用 touch 事件（跟手时要 preventDefault 拦下浏览器的横向滚动和返回手势），鼠标用 pointer 事件
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let g: { x: number; y: number; p0: number; t: number; last: number; v: number; locked: boolean | null } | null =
      null;

    const start = (x: number, y: number, target: EventTarget | null, t: number) => {
      const isOpen = live.current.open;
      if (isOpen && live.current.searchExpanded) return;
      if (!isOpen && !live.current.enabled) return;
      if (!isOpen && x - el.getBoundingClientRect().left > el.clientWidth * LEFT_ZONE) return;
      g = { x, y, p0: isOpen ? 1 : 0, t, last: isOpen ? 1 : 0, v: 0, locked: null };
      // 关着时，按下的地方是页面自己的手势区就不管（开着时整屏左滑都能收）
      if (!isOpen && pageOwns(target, el)) g = null;
    };
    /** 返回 true = 这一下归抽屉，调用方要拦掉浏览器默认行为 */
    const move = (x: number, y: number, t: number): boolean => {
      if (!g) return false;
      const dx = x - g.x;
      const dy = y - g.y;
      if (g.locked === null) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return false;
        // 横向为主才算；关着时只认往右，开着时只认往左
        g.locked = Math.abs(dx) > Math.abs(dy) && (g.p0 === 0 ? dx > 0 : dx < 0);
        if (!g.locked) {
          g = null;
          return false;
        }
      }
      const w = live.current.width;
      const next = Math.min(1, Math.max(0, g.p0 + dx / w));
      g.v = ((next - g.last) * w) / Math.max(1, t - g.t); // px/ms
      g.t = t;
      g.last = next;
      setDrag(next);
      return true;
    };
    const end = () => {
      const s = g;
      g = null;
      if (!s?.locked) return;
      // 按速度往前推一段再决定停在哪边（Apple 的 project 公式，减速率 0.998）
      const projected = s.last + (s.v * 0.998) / (1 - 0.998) / live.current.width;
      setOpen(projected > 0.5);
      setDrag(null);
    };

    // 一根手指按下后，滑动和抬起直接在按下的那个元素上听：浏览器只把这两种事件发给按下的元素，
    // 拖到一半页面刷新（工单每 4 秒轮询、数据刚回来重画列表）把它从页面上换掉后，事件就冒泡不到外框，抽屉会停在半路
    let held: EventTarget | null = null;
    const release = () => {
      if (!held) return;
      held.removeEventListener('touchmove', tm as EventListener);
      held.removeEventListener('touchend', te);
      held.removeEventListener('touchcancel', te);
      held = null;
    };
    const te = () => {
      release();
      end();
    };
    const tm = (e: TouchEvent) => {
      if (move(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp) && e.cancelable) e.preventDefault();
    };
    const ts = (e: TouchEvent) => {
      release();
      if (e.touches.length !== 1) {
        g = null;
        return;
      }
      start(e.touches[0].clientX, e.touches[0].clientY, e.target, e.timeStamp);
      if (!g || !e.target) return;
      held = e.target;
      held.addEventListener('touchmove', tm as EventListener, { passive: false });
      held.addEventListener('touchend', te);
      held.addEventListener('touchcancel', te);
    };
    const pd = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button === 0) start(e.clientX, e.clientY, e.target, e.timeStamp);
    };
    const pm = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') move(e.clientX, e.clientY, e.timeStamp);
    };
    const pu = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') end();
    };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('pointerdown', pd);
    window.addEventListener('pointermove', pm);
    window.addEventListener('pointerup', pu);
    return () => {
      el.removeEventListener('touchstart', ts);
      release();
      el.removeEventListener('pointerdown', pd);
      window.removeEventListener('pointermove', pm);
      window.removeEventListener('pointerup', pu);
    };
  }, []);

  // 换页了（点抽屉里的项、或者页面自己跳转）就合上
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (pathname !== lastPath.current) {
      lastPath.current = pathname;
      setOpen(false);
    }
  }, [pathname]);

  const moving = drag !== null;
  const drawerSpring = `${SPRING}, width .38s cubic-bezier(.28,.84,.42,1)`;
  const mainShift = open && searchExpanded && !moving ? fullWidth : p * baseWidth;
  const mainScale = open && searchExpanded && !moving ? 0.94 : 1 - p * 0.06;
  return (
    <DrawerCtx.Provider value={api}>
      <div className={`gd${moving ? ' dragging' : ''}${searchExpanded ? ' is-searching' : ''}`} ref={frame}>
        <aside
          className="gd-drawer"
          aria-hidden={p === 0}
          inert={p === 0}
          style={{
            width,
            transform: `translateX(${(p - 1) * 0.3 * baseWidth}px)`,
            transition: moving ? 'none' : drawerSpring,
          }}
        >
          {used && (
            <Suspense fallback={<DrawerSkeleton />}>
              <DrawerBody key={token} open={p > 0} close={close} onSearchModeChange={setSearchExpanded} />
            </Suspense>
          )}
        </aside>
        <div
          className={`gd-main${p > 0 ? ' pushed' : ''}`}
          style={{
            transform: p > 0 ? `translateX(${mainShift}px) scale(${mainScale})` : undefined,
            borderRadius: `${p * 34}px`,
            transition: moving ? 'none' : `${SPRING}, border-radius .5s`,
          }}
          inert={open}
        >
          {children}
          <GlobalAiDock />
        </div>
        {p > 0 && !searchExpanded && (
          // 遮罩：盖在右边露出的页面上，点一下合上；拖动时跟着变深浅
          <button
            type="button"
            aria-label="关上菜单"
            className="gd-cover"
            style={{
              opacity: p,
              transform: `translateX(${mainShift}px) scale(${mainScale})`,
              borderRadius: `${p * 34}px`,
              transition: moving ? 'none' : `${SPRING}, border-radius .5s`,
            }}
            onClick={() => !moving && setOpen(false)}
          />
        )}
      </div>
    </DrawerCtx.Provider>
  );
}

/** 抽屉内容的代码还没下完：和 DrawerBody 同样的版面（搜索框、澍智管家、通知三行、常用应用四行、底部我的） */
function DrawerSkeleton() {
  return (
    <div className="gd-body" role="status" aria-label="加载中">
      <i className="sk gd-srch" />
      <div className="gd-nv">
        <i className="sk" style={{ width: 18, height: 18, borderRadius: 5 }} />
        <i className="sk" style={{ width: 72, height: 16 }} />
      </div>
      <div className="gd-dg">
        <i className="sk" style={{ width: 32, height: 15 }} />
      </div>
      {[64, 52, 70].map((w) => (
        <div key={w} className="gd-dn">
          <i className="sk" style={{ width: 22, height: 22, borderRadius: 6, flex: 'none' }} />
          <span className="gd-dn-t">
            <i className="sk" style={{ width: `${w}%`, height: 14 }} />
            <i className="sk" style={{ width: '40%', height: 11, marginTop: 7 }} />
          </span>
        </div>
      ))}
      <div className="gd-dg">
        <i className="sk" style={{ width: 64, height: 15 }} />
      </div>
      {[72, 72, 72, 72].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
        <div key={i} className="gd-da">
          <i className="sk" style={{ width: 21, height: 21, borderRadius: 6, flex: 'none' }} />
          <i className="sk" style={{ width: w, height: 15 }} />
        </div>
      ))}
      <div className="gd-pad" />
      <div className="gd-foot">
        <i className="sk gd-av" />
        <i className="sk" style={{ width: 96, height: 16 }} />
      </div>
    </div>
  );
}
