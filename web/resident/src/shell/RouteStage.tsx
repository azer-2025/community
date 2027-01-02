import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import './route-stage.css';

function isDemoRoute(p: string) {
  return p === '/demo' || p.startsWith('/demo/');
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 全站方向感知 iOS 26 弹簧转场容器：
 * - /demo/* 内部（五格底部 Tab 与二级栈页）完全交给 Stack.tsx 自己的 iOS 导航栈处理，
 *   绝不叠加第二层动画，彻底消除底部栏与页面抖动；
 * - 进出 /s/* 服务页时用 useLayoutEffect（首帧绘制前起播），杜绝首帧先画在 0 再跳到偏移位的 1 帧闪烁；
 * - 动画结束后不保留 transform / will-change，绝不破坏内部 position: fixed 元素。
 */
export function RouteStage({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const stageRef = useRef<HTMLDivElement>(null);
  const prevPathRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const prev = prevPathRef.current;
    prevPathRef.current = pathname;
    if (prev === null || prev === pathname) return;

    const el = stageRef.current;
    if (!el || typeof el.animate !== 'function') return;

    // 中断未完成的旧转场，防止快速连点排队或抖动
    for (const anim of el.getAnimations()) anim.cancel();

    // /demo/* 内部切换（服务/社区/管家/OPC/我的 及工单/快递等二级页）由 Stack.tsx 原生接管，零叠加
    if (isDemoRoute(prev) && isDemoRoute(pathname)) return;

    const reduced = prefersReducedMotion();
    if (reduced) {
      el.animate([{ opacity: 0.94 }, { opacity: 1 }], {
        duration: 120,
        easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
      });
      return;
    }

    const isBack = navType === 'POP';
    const offset = isBack ? -12 : 14;
    const duration = isBack ? 200 : 220;

    el.animate(
      [
        { opacity: 0.92, transform: `translate3d(${offset}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration,
        easing: 'cubic-bezier(0.28, 0.84, 0.42, 1)',
      },
    );
  }, [pathname, navType]);

  return (
    <div ref={stageRef} className="rt-stage">
      {children}
    </div>
  );
}
