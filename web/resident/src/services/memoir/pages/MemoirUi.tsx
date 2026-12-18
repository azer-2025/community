import { ChevronLeft, MoreHorizontal } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTitle } from '../../../components';
import { BASE } from '../api';

/** 延迟卸载的显隐状态（附 24ms 兜底定时器，防止后台标签页挂起 rAF） */
export function usePresence(open: boolean, exitMs = 240) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let done = false;
      const enter = () => {
        if (done) return;
        done = true;
        void document.body.offsetHeight;
        setShown(true);
      };
      let r2 = 0;
      const r1 = requestAnimationFrame(() => {
        r2 = requestAnimationFrame(enter);
      });
      const t = window.setTimeout(enter, 24);
      return () => {
        done = true;
        cancelAnimationFrame(r1);
        cancelAnimationFrame(r2);
        window.clearTimeout(t);
      };
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);
  return { mounted, shown };
}

export const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

let lastDepth = 0;

function routeDepth(pathname: string): number {
  if (/\/chapter\/|\/preview|\/print/.test(pathname)) return 2;
  if (/\/book\//.test(pathname)) return 1;
  return 0;
}

/** 按路由层级计算进右滑 / 退左滑方向类名 */
export function useMemoirDir(): string {
  const { pathname } = useLocation();
  const depth = routeDepth(pathname);
  const dirRef = useRef<string>(depth > lastDepth ? 'mm-dir-fwd' : depth < lastDepth ? 'mm-dir-back' : '');
  useEffect(() => {
    lastDepth = depth;
  }, [depth]);
  return dirRef.current;
}

/** 对齐生活记账 / 智能菜谱顶部栏：左 42×42 磨砂返回圆钮 + 居中粗标题 + 右侧操作槽 */
export function MemoirHeader({
  title,
  right,
  fallback = BASE,
  wide = false,
}: {
  title: string;
  right?: ReactNode;
  fallback?: string;
  wide?: boolean;
}) {
  const navigate = useNavigate();
  useTitle(title);

  const handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  };

  return (
    <header className={`mm-header${wide ? ' is-wide' : ''}`}>
      <div className="mm-header-left">
        <button type="button" className="mm-circle-btn" aria-label="返回" onClick={handleBack}>
          <ChevronLeft size={21} strokeWidth={2.2} />
        </button>
      </div>
      <h1 className="mm-header-title">{title}</h1>
      <div className="mm-header-right">{right ?? <span className="mm-circle-spacer" />}</div>
    </header>
  );
}

export interface MemoirMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

/** 1:1 复用生活记账 iOS 26 液态玻璃右上角悬浮菜单 */
export function MemoirGlassMenu({ items, ariaLabel = '更多操作' }: { items: MemoirMenuItem[]; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const { mounted, shown } = usePresence(open, 240);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="mm-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`mm-circle-btn${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted && (
        <div className={`mm-glass-menu${shown ? ' is-open' : ''}`} role="menu">
          <div className="mm-pop-inner">
            {items.map((item) => (
              <div key={item.key}>
                {item.dividerBefore && <hr className="mm-menu-div" />}
                <button
                  type="button"
                  role="menuitem"
                  className={`mm-menu-item${item.danger ? ' is-danger' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                >
                  <span className="mm-menu-ic" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
