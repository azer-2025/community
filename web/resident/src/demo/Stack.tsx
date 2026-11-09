import { type ComponentType, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import Chat from './Chat';
import { Mine, Services, TabBar, Tickets } from './Pages';

/**
 * 演示页的导航栈（照 iOS 的 push / pop）：
 * - 对话页是栈底，一直挂着（对话内容不会因为去看工单就没了）；
 * - 服务 / 工单 / 我的从右边推进来，盖在对话页上，对话页往左退一点、变暗；
 * - 回管家时页面往右滑走；从左边缘往右拖也能返回，跟手，松手按速度决定退不退；
 * - 服务、工单、我的之间切换（底部菜单）是淡入淡出，和 iOS 标签栏一样不滑动。
 */

const PAGES = { svc: Services, tickets: Tickets, mine: Mine } satisfies Record<string, ComponentType>;
/** 底部菜单里的位置（0 是管家） */
const TAB_INDEX: Record<PageKey, number> = { svc: 1, tickets: 2, mine: 3 };
type PageKey = keyof typeof PAGES;

/** '/demo/tickets' → 'tickets'；'/demo/' → null（对话页）；认不出的返回 undefined */
function pageOf(pathname: string): PageKey | null | undefined {
  const rest = pathname.replace(/^\/demo\/?/, '').replace(/\/$/, '');
  if (rest === '') return null;
  return rest in PAGES ? (rest as PageKey) : undefined;
}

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
    if (key === null) {
      setLayers((ls) => ls.map((l) => ({ ...l, phase: 'out', how: 'slide' })));
    } else {
      const how = shown === null ? 'slide' : 'fade';
      setLayers((ls) => [
        ...ls.filter((l) => l.phase !== 'out' || l.how === 'fade'),
        { id: ++layerSeq, key, phase: 'pre', how },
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
    if (projected > width / 2) nav('/demo/');
  };

  if (key === undefined) return <Navigate to="/demo/" replace />;

  const top = layers.filter((l) => l.phase !== 'out').at(-1);
  // 对话页被盖住的程度：1 = 完全退到左边、变暗；拖返回时跟手变小
  const covered = shown === null ? 0 : drag === null ? 1 : 1 - drag / width;
  const dragging = drag !== null;

  return (
    <>
      <div
        className={`dm-base${covered > 0 ? ' under' : ''}${dragging ? ' drag' : ''}`}
        style={{ transform: covered > 0 ? `translateX(${-covered * 28}%)` : undefined }}
        inert={covered > 0}
      >
        <Chat />
        <div className="dm-base-dim" style={{ opacity: covered }} />
      </div>
      {layers.map((l) => {
        const isTop = l === top;
        return (
          <div
            key={l.id}
            className={`dm-layer ${l.how} ${l.phase}${isTop && dragging ? ' drag' : ''}`}
            style={isTop && dragging ? { transform: `translateX(${drag}px)` } : undefined}
            inert={!isTop}
          >
            {(() => {
              const Page = PAGES[l.key];
              return <Page />;
            })()}
            {isTop && (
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
      <TabBar
        active={shown ? TAB_INDEX[shown] : 0}
        offset={shown === null ? '110%' : `${drag ?? 0}px`}
        dragging={dragging}
      />
    </>
  );
}
