import {
  Building2,
  Car,
  ChevronLeft,
  Droplets,
  Flame,
  MoreHorizontal,
  ReceiptText,
  Thermometer,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../components';

/** 与生活记账（services/ledger）完全一致的 8 色比例条色板 */
export const BILL_COLORS = [
  '#C47DF5',
  '#F5D01A',
  '#8B6D73',
  '#A1A1AA',
  '#60A5FA',
  '#34D399',
  '#FB923C',
  '#F472B6',
] as const;

export function billColorAt(index: number): string {
  return BILL_COLORS[index % BILL_COLORS.length];
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface FeeTone {
  bg: string;
  fg: string;
}

/** 按费用名称映射柔和圆形底色与图标 */
export function feeToneOf(feeType: string): FeeTone {
  if (/物业|管理|服务/.test(feeType)) return { bg: '#F3E8FF', fg: '#7E22CE' };
  if (/水/.test(feeType) && /电/.test(feeType)) return { bg: '#FEF9C3', fg: '#A16207' };
  if (/水/.test(feeType)) return { bg: '#DBEAFE', fg: '#1D4ED8' };
  if (/电/.test(feeType)) return { bg: '#FEF3C7', fg: '#B45309' };
  if (/气|燃/.test(feeType)) return { bg: '#FFEDD5', fg: '#C2410C' };
  if (/车|停|泊/.test(feeType)) return { bg: '#E0E7FF', fg: '#4338CA' };
  if (/暖|热/.test(feeType)) return { bg: '#FFE4E6', fg: '#BE123C' };
  if (/网|宽带/.test(feeType)) return { bg: '#CCFBF1', fg: '#0F766E' };
  if (/垃圾|卫生|保洁/.test(feeType)) return { bg: '#DCFCE7', fg: '#15803D' };
  return { bg: '#F4F4F5', fg: '#3F3F46' };
}

export function FeeIcon({ feeType, size = 20 }: { feeType: string; size?: number }) {
  const props = { size, strokeWidth: 2 };
  if (/物业|管理|服务/.test(feeType)) return <Building2 {...props} />;
  if (/水/.test(feeType) && !/电/.test(feeType)) return <Droplets {...props} />;
  if (/电/.test(feeType)) return <Zap {...props} />;
  if (/气|燃/.test(feeType)) return <Flame {...props} />;
  if (/车|停|泊/.test(feeType)) return <Car {...props} />;
  if (/暖|热/.test(feeType)) return <Thermometer {...props} />;
  if (/网|宽带/.test(feeType)) return <Wifi {...props} />;
  if (/垃圾|卫生|保洁/.test(feeType)) return <Trash2 {...props} />;
  return <ReceiptText {...props} />;
}

export function FeeAvatar({ feeType, size = 44, muted = false }: { feeType: string; size?: number; muted?: boolean }) {
  const tone = feeToneOf(feeType);
  const style: CSSProperties = {
    width: size,
    height: size,
    background: muted ? '#F4F4F5' : tone.bg,
    color: muted ? '#71717A' : tone.fg,
  };
  return (
    <span className="bl-fee-av" style={style} aria-hidden="true">
      <FeeIcon feeType={feeType} size={Math.round(size * 0.45)} />
    </span>
  );
}

/** 紧凑居中顶部栏：左 42×42 圆形返回/关闭钮 + 居中粗体标题 + 右 42×42 插槽 */
export function BillsHeader({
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
  const headerRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useTitle(title);

  // 监听同页主滚动容器，滚动超过 8px 自动浮现苹果毛玻璃底边
  useEffect(() => {
    const page = headerRef.current?.parentElement;
    if (!page) return;
    const scroller = page.querySelector<HTMLElement>('.r-scroll, .gnl-scroll, .ha-scroll');
    if (!scroller) return;
    const onScroll = () => setScrolled(scroller.scrollTop > 8);
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToTop = () => {
    const scroller = headerRef.current?.parentElement?.querySelector<HTMLElement>('.r-scroll, .gnl-scroll, .ha-scroll');
    scroller?.scrollTo({
      top: 0,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };

  return (
    <header ref={headerRef} className={`bl-header${scrolled ? ' is-scrolled' : ''}`}>
      <button
        type="button"
        className="bl-circle-btn"
        aria-label={leftIcon === 'close' ? '关闭' : '返回'}
        onClick={handleBack}
      >
        {leftIcon === 'close' ? <X size={19} strokeWidth={2.2} /> : <ChevronLeft size={21} strokeWidth={2.2} />}
      </button>
      <h1 className="bl-header-title">
        <button type="button" className="rt-top-btn" onClick={scrollToTop}>
          {title}
        </button>
      </h1>
      <div className="bl-header-right">{right ?? <span className="bl-circle-spacer" />}</div>
    </header>
  );
}

export interface BillsMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** 延迟卸载的显隐状态（附 24ms 兜底定时器，防止后台/节流标签页挂起 rAF） */
function usePresence(open: boolean, exitMs = 280) {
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

/** iOS 26 液态玻璃右上角悬浮菜单（Portal 顶层渲染避免 iOS 嵌套毛玻璃失效 + 水滴形变展开 + 内层去模糊渐显） */
export function BillsGlassMenu({ items, ariaLabel = '更多操作' }: { items: BillsMenuItem[]; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const { mounted, shown } = usePresence(open, 240);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 64, right: 16 });

  const updatePos = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      top: Math.round(r.bottom + 10),
      right: Math.max(12, Math.round(window.innerWidth - r.right)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!btnRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
    };
  }, [open, updatePos]);

  return (
    <div className="bl-menu-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`bl-circle-btn${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          updatePos();
          setOpen((v) => !v);
        }}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className={`bl-glass-menu${shown ? ' is-open' : ''}`}
            role="menu"
            style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 260 }}
          >
            <div className="bl-pop-inner">
              {items.map((item) => (
                <div key={item.key}>
                  {item.dividerBefore && <hr className="bl-menu-div" />}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    className={`bl-menu-item${item.danger ? ' is-danger' : ''}`}
                    onClick={() => {
                      if (item.disabled) return;
                      setOpen(false);
                      item.onClick();
                    }}
                  >
                    <span className="bl-menu-ic" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** 自包含悬浮底部面板（不依赖未合并的全局 IosSheet，兼容 origin/main） */
export function BillsSheet({
  open = true,
  title,
  subtitle,
  onClose,
  busy = false,
  children,
}: {
  open?: boolean;
  title?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const { mounted, shown } = usePresence(open, 280);
  const [inputFocused, setInputFocused] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    if (!mounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted, close]);

  useEffect(() => {
    if (!mounted) {
      setInputFocused(false);
      return;
    }
    const body = bodyRef.current;
    if (!body) return;
    let blurTimer = 0;
    let scrollTimer = 0;

    const isField = (el: EventTarget | null): el is HTMLElement =>
      el instanceof HTMLElement &&
      (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable) &&
      !(el instanceof HTMLInputElement && ['checkbox', 'radio', 'file', 'range', 'button', 'submit'].includes(el.type));

    const onFocusIn = (e: FocusEvent) => {
      if (!isField(e.target)) return;
      window.clearTimeout(blurTimer);
      setInputFocused(true);
      const target = e.target;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        const br = body.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        if (tr.top < br.top + 14 || tr.bottom > br.bottom - 14) {
          const nextTop = body.scrollTop + (tr.top - br.top) - Math.max(16, (br.height - tr.height) / 2);
          body.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
        }
      }, 220);
    };

    const onFocusOut = () => {
      window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isField(document.activeElement) || !body.contains(document.activeElement)) {
          setInputFocused(false);
        }
      }, 120);
    };

    body.addEventListener('focusin', onFocusIn);
    body.addEventListener('focusout', onFocusOut);
    return () => {
      window.clearTimeout(blurTimer);
      window.clearTimeout(scrollTimer);
      body.removeEventListener('focusin', onFocusIn);
      body.removeEventListener('focusout', onFocusOut);
    };
  }, [mounted]);

  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(
    <div className="bl-sheet-portal" data-no-drawer>
      <button
        type="button"
        aria-label="关闭面板"
        tabIndex={-1}
        className={`bl-sheet-dim${shown ? ' on' : ''}`}
        onClick={close}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : '操作面板'}
        className={`bl-sheet${shown ? ' on' : ''}${inputFocused ? ' is-input-focus' : ''}`}
      >
        <div className="bl-sheet-grab" aria-hidden="true" />
        {(title || subtitle) && (
          <div className="bl-sheet-head">
            <div>
              {title && <h3>{title}</h3>}
              {subtitle && <p>{subtitle}</p>}
            </div>
            <button type="button" className="bl-circle-btn bl-sheet-x" aria-label="关闭" onClick={close}>
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>
        )}
        <div className="bl-sheet-body" ref={bodyRef}>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** iOS 26 液态玻璃滑动胶囊分段控制器（支持点击弹簧滑动 + 按住拖拽跟手切换 + 动态隐现分割线） */
export function BillsSlidingSeg<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; dragging: boolean; pointerId: number } | null>(null);
  const [pressing, setPressing] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const count = Math.max(options.length, 1);
  const valueIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const visualIdx = dragIdx ?? valueIdx;
  const activeRounded = Math.min(count - 1, Math.max(0, Math.round(visualIdx)));

  const ratioFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 6) return valueIdx;
    const innerW = rect.width - 6;
    const segW = innerW / count;
    const x = clientX - rect.left - 3 - segW / 2;
    return Math.min(count - 1, Math.max(0, x / segW));
  };

  const pillStyle: CSSProperties = {
    width: `calc((100% - 6px) / ${count})`,
    transform: `translate3d(${visualIdx * 100}%, 0, 0)${pressing ? ' scale(1.015, 1.05)' : ''}`,
  };

  return (
    <div
      ref={trackRef}
      className={`bl-seg${pressing ? ' is-pressing' : ''}${dragIdx !== null ? ' is-dragging' : ''}`}
      role="tablist"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${count}, 1fr)` }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        dragRef.current = { startX: e.clientX, dragging: false, pointerId: e.pointerId };
        setPressing(true);
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d) return;
        if (!d.dragging && Math.abs(e.clientX - d.startX) > 6) {
          d.dragging = true;
          try {
            trackRef.current?.setPointerCapture(e.pointerId);
          } catch {
            // ignore capture errors on synthetic events
          }
        }
        if (d.dragging) {
          setDragIdx(ratioFromClientX(e.clientX));
        }
      }}
      onPointerUp={(e) => {
        const d = dragRef.current;
        dragRef.current = null;
        setPressing(false);
        if (d?.dragging) {
          const target = Math.min(count - 1, Math.max(0, Math.round(ratioFromClientX(e.clientX))));
          setDragIdx(null);
          const nextOpt = options[target];
          if (nextOpt && nextOpt.value !== value) onChange(nextOpt.value);
        } else {
          setDragIdx(null);
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setPressing(false);
        setDragIdx(null);
      }}
    >
      <span className="bl-seg-pill" style={pillStyle} aria-hidden="true" />
      {options.map((opt, i) => {
        const isSelected = i === activeRounded;
        const showSep = i > 0 && i !== activeRounded && i - 1 !== activeRounded;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={opt.value === value}
            className={`bl-seg-btn${isSelected ? ' on' : ''}`}
            onClick={() => {
              if (opt.value !== value) onChange(opt.value);
            }}
          >
            {i > 0 && <span className={`bl-seg-sep${showSep ? ' show' : ''}`} aria-hidden="true" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface BillBarSegment {
  key: string;
  label: string;
  pct: number;
  color: string;
}

/** 彩色圆角比例条卡片（随勾选状态平滑过渡宽度） */
export function BillsProportionBar({
  title,
  valueText,
  segments,
  emptyText = '暂无费用明细',
}: {
  title: string;
  valueText: string;
  segments: BillBarSegment[];
  emptyText?: string;
}) {
  return (
    <section className="bl-card bl-bar-card" aria-label={title}>
      <div className="bl-bar-head">
        <span className="bl-muted">{title}</span>
        <b className="bl-bar-val">{valueText}</b>
      </div>
      {segments.length > 0 ? (
        <>
          <div className="bl-bar-track" aria-hidden="true">
            {segments.map((seg) => (
              <span
                key={seg.key}
                className="bl-bar-seg"
                style={{ width: `${Math.max(seg.pct, 0.5)}%`, background: seg.color }}
              />
            ))}
          </div>
          <div className="bl-bar-legend">
            {segments.map((seg) => (
              <span key={seg.key} className="bl-legend-item">
                <i style={{ background: seg.color }} />
                {seg.label} {Math.round(seg.pct)}%
              </span>
            ))}
          </div>
        </>
      ) : (
        <p className="bl-bar-empty">{emptyText}</p>
      )}
    </section>
  );
}

/** 通用缴费说明底部面板 */
export function BillsHelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <BillsSheet open={open} title="缴费说明" subtitle="本户账单按物业导入为准" onClose={onClose}>
      <ul className="bl-help-list">
        <li>
          <b>仅显示待缴，不收滞纳金</b>
          <p>账单由物业每月统一导入，只列「待缴」项目，不会产生额外滞纳金。对金额有疑问可直接联系物业前台核对。</p>
        </li>
        <li>
          <b>支持多笔勾选合并缴</b>
          <p>在首页勾几笔一起缴，合计金额由物业账单中台实时计算，避免重复扣款。</p>
        </li>
        <li>
          <b>前台已收金额自动抵扣</b>
          <p>如果已在物业前台交过一部分，线上只缴剩下的部分。在前台交的钱不出电子收据，请保存前台开具的纸质收据。</p>
        </li>
        <li>
          <b>电子收据与发票说明</b>
          <p>线上缴清后可在「缴费记录」随时查看电子收据；电子收据为缴费凭证而非税务发票，如需发票请联系物业前台。</p>
        </li>
      </ul>
      <button type="button" className="bl-btn-black bl-btn-block" onClick={onClose}>
        知道了
      </button>
    </BillsSheet>
  );
}
