import { type ComponentType, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { pagesFor } from '../nav';
import { Analysis } from './Analysis';
import { Booking } from './Booking';
import Chat from './Chat';
import { Community } from './Community';
import { CommunityCompose } from './CommunityCompose';
import { CommunityPost } from './CommunityPost';
import { Coupons } from './Coupons';
import { Goods } from './Goods';
import { useHome } from './home';
import { SubPage } from './Layout';
import { Logs } from './Logs';
import { Manual } from './Manual';
import { Marketing } from './Marketing';
import { Orders } from './Orders';
import { Poster } from './Poster';
import { Products } from './Products';
import { Report } from './Report';
import { Skills } from './Skills';
import { Staffing } from './Staffing';
import { Stores } from './Stores';
import { Biz, Mine, TabBar } from './Tabs';

/**
 * 商户端的导航栈，和居民端演示页（web/resident/src/demo/Stack.tsx）一样照 iOS 的标签栏 + push / pop：
 * - 对话页（AI 店长）是栈底，一直挂着；
 * - 底部菜单固定在首页、经营、技能、社区、我的五页上，五页之间切换是淡入淡出；
 * - 二级页（接单管理、接单分析、经营报告、营销内容、商品与补货、排班、商品管理、门店与店员、优惠券、社区帖子详情和发动态，
 *   和 pages/ 目录登记的销售数据）从右边推进来，盖住底部菜单；社区帖子详情带 ?id=；
 *   返回时滑走；从左边缘往右拖也能返回。
 */

/** back：二级页左上角返回，回到推它进来的那一页 */
type PageProps = { back: () => void };
const TAB_PAGES = { biz: Biz, skills: Skills, community: Community, mine: Mine } satisfies Record<
  string,
  ComponentType
>;
type TabKey = keyof typeof TAB_PAGES;
/** 底部菜单里的位置（0 是 AI 店长） */
const TAB_INDEX: Record<TabKey, number> = { biz: 1, skills: 2, community: 3, mine: 4 };
const OWN_SUB = {
  orders: Orders,
  analysis: Analysis,
  report: Report,
  marketing: Marketing,
  goods: Goods,
  staffing: Staffing,
  manual: Manual,
  products: Products,
  stores: Stores,
  coupons: Coupons,
  booking: Booking,
  logs: Logs,
  poster: Poster,
  'community-post': CommunityPost,
  'community-new': CommunityCompose,
} satisfies Record<string, ComponentType<PageProps>>;

/**
 * pages/<功能>/ 目录登记的页面（nav.ts）放进二级页：左上角返回、外壳的大标题；
 * 页面自己的标题（PageHead 的 h1）由 .mc-legacy 藏掉，说明文字留着。
 */
function legacyPages(role: Parameters<typeof pagesFor>[0]): Record<string, ComponentType<PageProps>> {
  return Object.fromEntries(
    pagesFor(role).map((p) => [
      p.path.replace(/^\//, ''),
      ({ back }: PageProps) => (
        <SubPage title={p.label} back={back} gray>
          <div className="mc-legacy">
            <p.component />
          </div>
        </SubPage>
      ),
    ]),
  );
}

type PageKey = string;

/** 推入、返回用的时长；和 CSS 里 .dm-layer / .dm-base 的 transition 一致 */
const SLIDE_MS = 500;
const FADE_MS = 260;

interface Layer {
  id: number;
  key: PageKey;
  /** pre：刚挂上、还在屏幕外（或透明）；in：在位；out：正在离开 */
  phase: 'pre' | 'in' | 'out';
  how: 'slide' | 'fade';
}

let layerSeq = 0;

export default function Stack() {
  const { me } = useHome();
  const [SUB_PAGES] = useState(() => ({ ...legacyPages(me.user.role), ...OWN_SUB }));
  const PAGES: Record<string, ComponentType<PageProps>> = { ...TAB_PAGES, ...SUB_PAGES };
  const isSub = (k: PageKey | null): boolean => k !== null && k in SUB_PAGES;
  /** '/orders' → 'orders'；'/' → null（对话页）；认不出的返回 undefined */
  const pageOf = (pathname: string): PageKey | null | undefined => {
    const rest = pathname.replace(/^\//, '').replace(/\/$/, '');
    if (rest === '') return null;
    return rest in PAGES ? rest : undefined;
  };
  const { pathname } = useLocation();
  const key = pageOf(pathname);
  const nav = useNavigate();
  const [layers, setLayers] = useState<Layer[]>(() =>
    key ? [{ id: ++layerSeq, key, phase: 'in', how: 'slide' }] : [],
  );
  const [shown, setShown] = useState<PageKey | null>(key ?? null);
  const [drag, setDrag] = useState<number | null>(null); // 左边缘返回手势：页面右移了多少 px
  const width = window.innerWidth;

  // 地址变了就安排进出场（渲染时比较上一次的页面，React 允许这种写法）
  if (key !== undefined && key !== shown) {
    setShown(key);
    const current = layers.filter((l) => l.phase !== 'out');
    const backTo = current.findIndex((l) => l.key === key);
    if (key === null) {
      setLayers((ls) => ls.map((l) => ({ ...l, phase: 'out', how: isSub(l.key) ? 'slide' : 'fade' })));
    } else if (isSub(shown) && backTo >= 0 && backTo < current.length - 1) {
      // 从二级页返回到下面那页：上面的滑走
      const leaving = new Set(current.slice(backTo + 1).map((l) => l.id));
      setLayers((ls) => ls.map((l) => (leaving.has(l.id) ? { ...l, phase: 'out', how: 'slide' } : l)));
    } else if (isSub(key)) {
      setLayers((ls) => [...ls.filter((l) => l.phase !== 'out'), { id: ++layerSeq, key, phase: 'pre', how: 'slide' }]);
    } else {
      setLayers((ls) => [
        ...ls.filter((l) => l.phase !== 'out' || l.how === 'fade'),
        { id: ++layerSeq, key, phase: 'pre', how: 'fade' },
      ]);
    }
  }

  // pre → in：先让新页在屏幕外画一帧，下一帧再放进来，transition 才有起点
  const hasPre = layers.some((l) => l.phase === 'pre');
  useEffect(() => {
    if (!hasPre) return;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() =>
        setLayers((ls) => {
          const top = ls[ls.length - 1];
          // 新页放进来；被盖住的旧页淡出（标签切换）
          return ls.map((l) =>
            l.phase === 'pre' ? { ...l, phase: 'in' } : top.how === 'fade' ? { ...l, phase: 'out', how: 'fade' } : l,
          );
        }),
      );
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [hasPre]);

  // 离场动画放完再卸掉
  const outIds = layers
    .filter((l) => l.phase === 'out')
    .map((l) => l.id)
    .join(',');
  useEffect(() => {
    if (!outIds) return;
    const ids = outIds.split(',').map(Number);
    const slow = layers.some((l) => ids.includes(l.id) && l.how === 'slide');
    const t = window.setTimeout(
      () => setLayers((ls) => ls.filter((l) => !ids.includes(l.id))),
      slow ? SLIDE_MS : FADE_MS,
    );
    return () => window.clearTimeout(t);
  }, [outIds, layers]);

  /* ---------- 左边缘拖动返回 ---------- */
  const g = useRef<{ x: number; y: number; t: number; v: number; locked: boolean | null } | null>(null);
  const down = (e: RPointerEvent) => {
    g.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, v: 0, locked: null };
  };
  const move = (e: RPointerEvent) => {
    const s = g.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (s.locked === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.locked = dx > Math.abs(dy);
      if (!s.locked) {
        g.current = null;
        return;
      }
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    const next = Math.max(0, dx);
    s.v = (next - (drag ?? 0)) / Math.max(1, e.timeStamp - s.t);
    s.t = e.timeStamp;
    setDrag(next);
  };
  const up = () => {
    const s = g.current;
    g.current = null;
    if (!s?.locked || drag === null) {
      setDrag(null);
      return;
    }
    // 按速度往前推一段再决定（Apple 的 project 公式，减速率 0.998）
    const projected = drag + (s.v * 0.998) / (1 - 0.998);
    setDrag(null);
    if (projected > width / 2) goBack();
  };

  const live = layers.filter((l) => l.phase !== 'out');
  const top = live.at(-1);
  /** 二级页下面压着的那页（标签页）；没有就是对话页 */
  const below = top && isSub(top.key) ? live.at(-2) : undefined;
  /** 二级页左上角返回、左边缘拖动返回：回到推它进来的那一页（标签页之间不返回，点底部菜单切） */
  function goBack() {
    nav(below ? `/${below.key}` : '/');
  }

  if (key === undefined) return <Navigate to="/" replace />;

  const dragging = drag !== null;
  // 被二级页盖住的程度：1 = 完全退到左边、变暗；拖返回时跟手变小
  const follow = drag === null ? 1 : 1 - drag / width;
  const subOnChat = isSub(shown) && !below;
  const covered = subOnChat ? follow : 0;
  const underShift = top?.phase === 'in' && below ? follow : 0;
  /** 底部菜单停在哪一格：二级页看它下面那页，直接盖在对话页上的二级页算管家 */
  const tabKey = (isSub(shown) ? below?.key : shown) as TabKey | null | undefined;

  return (
    <>
      <div
        className={`dm-base${covered > 0 ? ' under' : ''}${dragging ? ' drag' : ''}`}
        style={{ transform: covered > 0 ? `translateX(${-covered * 28}%)` : undefined }}
        inert={shown !== null}
      >
        <Chat />
        <div className="dm-base-dim" style={{ opacity: covered }} />
      </div>
      {layers.map((l) => {
        const isTop = l === top;
        const isBelow = l === below;
        const Page = PAGES[l.key];
        return (
          <div
            key={l.id}
            className={`dm-layer ${l.how} ${l.phase}${isSub(l.key) ? ' sub' : ''}${(isTop || isBelow) && dragging ? ' drag' : ''}`}
            style={
              isTop && dragging
                ? { transform: `translateX(${drag}px)` }
                : isBelow
                  ? { transform: `translateX(${-underShift * 28}%)` }
                  : undefined
            }
            inert={!isTop}
          >
            <Page back={goBack} />
            {isBelow && <div className="dm-base-dim" style={{ opacity: underShift }} />}
            {isTop && isSub(l.key) && (
              <div
                className="dm-back-grab"
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
              />
            )}
          </div>
        );
      })}
      <TabBar active={tabKey ? TAB_INDEX[tabKey] : 0} home={!tabKey} />
    </>
  );
}
