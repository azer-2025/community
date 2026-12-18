import { ChevronLeft, MoreHorizontal, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../components';

/** 对齐生活记账/智能菜谱顶部栏：左 42×42 磨砂圆钮 + 居中粗体标题 + 右 42×42 插槽 */
export function NoticesHeader({
  title,
  leftIcon = 'back',
  onBack,
  right,
}: {
  title: string;
  leftIcon?: 'back' | 'close';
  onBack?: () => void;
  right?: ReactNode;
}) {
  const navigate = useNavigate();
  useTitle(title);

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/demo/svc', { replace: true });
  };

  return (
    <header className="gn-header">
      <button
        type="button"
        className="gn-circle-btn"
        aria-label={leftIcon === 'close' ? '关闭' : '返回'}
        onClick={handleBack}
      >
        {leftIcon === 'close' ? <X size={19} strokeWidth={2.2} /> : <ChevronLeft size={21} strokeWidth={2.2} />}
      </button>
      <h1 className="gn-header-title">{title}</h1>
      <div className="gn-header-right">{right ?? <span className="gn-circle-spacer" />}</div>
    </header>
  );
}

export interface NoticesMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

/** 延迟卸载的显隐状态（附 24ms 兜底定时器，防止后台标签页挂起 rAF） */
function usePresence(open: boolean, exitMs = 240) {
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

/** 对齐生活记账 iOS 26 液态玻璃右上角悬浮菜单（水滴形变 + 棱镜色散边框 + 80ms 内层去模糊） */
export function NoticesGlassMenu({ items, ariaLabel = '更多操作' }: { items: NoticesMenuItem[]; ariaLabel?: string }) {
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

  return (
    <div className="gn-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`gn-circle-btn${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted && (
        <div className={`gn-glass-menu${shown ? ' is-open' : ''}`} role="menu">
          <div className="gn-pop-inner">
            {items.map((item) => (
              <div key={item.key}>
                {item.dividerBefore && <hr className="gn-menu-div" />}
                <button
                  type="button"
                  role="menuitem"
                  className={`gn-menu-item${item.active ? ' is-active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                >
                  <span className="gn-menu-ic" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                  {item.active && <i className="gn-menu-dot" aria-hidden="true" />}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const METER_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** 5 段胶囊进度条（对应截图 2 的 4 of 5 done 进度条） */
export function SegmentedMeter({ value, max, segments = 5 }: { value: number; max: number; segments?: number }) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const filled = Math.round(ratio * segments);
  const full = ratio >= 1 && max > 0;
  return (
    <div className="gn-meter" aria-hidden="true">
      {METER_SLOTS.slice(0, segments).map((slot) => (
        <span key={slot} className={`gn-meter-seg${slot < filled ? (full ? ' is-full' : ' is-on') : ''}`} />
      ))}
    </div>
  );
}
