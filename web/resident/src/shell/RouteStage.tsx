import { type ReactNode, useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import './route-stage.css';

const MAIN_TABS = new Set(['/demo', '/demo/', '/demo/svc', '/demo/community', '/demo/opc', '/demo/me']);

function normalizePath(p: string) {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

function isMainTab(p: string) {
  return MAIN_TABS.has(p) || MAIN_TABS.has(normalizePath(p));
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 全站方向感知 iOS 26 弹簧转场容器：
 * - 绝不通过改 key 重挂载子树（零请求重发、零组件闪烁）
 * - 使用 Web Animations API（纯 GPU transform + opacity，快速连点自动打断并无缝重定位）
 * - 主 Tab 间仅 180ms 极轻淡入；进入子页 20px 弹簧轻滑（260ms）；返回反向轻退 16px（240ms）
 */
export function RouteStage({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const stageRef = useRef<HTMLDivElement>(null);
  const prevPathRef = useRef<string | null>(null);

  useEffect(() => {
    const prev = prevPathRef.current;
    prevPathRef.current = pathname;
    if (prev === null || prev === pathname) return;

    const el = stageRef.current;
    if (!el || typeof el.animate !== 'function') return;

    // 中断未完成的旧转场，防止快速连点排队或抖动
    for (const anim of el.getAnimations()) anim.cancel();

    const reduced = prefersReducedMotion();
    const tabSwitch = isMainTab(prev) && isMainTab(pathname);

    if (reduced || tabSwitch) {
      el.animate([{ opacity: 0.92 }, { opacity: 1 }], {
        duration: reduced ? 120 : 180,
        easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
      });
      return;
    }

    const isBack = navType === 'POP';
    const offset = isBack ? -16 : 20;
    const duration = isBack ? 240 : 260;

    el.animate(
      [
        { opacity: isBack ? 0.94 : 0.9, transform: `translate3d(${offset}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
    );
  }, [pathname, navType]);

  return (
    <div ref={stageRef} className="rt-stage">
      {children}
    </div>
  );
}
