import { Check, ChevronRight, ChevronsUpDown, X } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Emoji } from './Emoji';

/**
 * iOS 51×31px 胶囊拨杆开关（Apple UISwitch）。
 * 传了 label 时渲染整行分组项（左图标/文字 + 右开关）；不传时只渲染拨杆本体。
 */
export function IosSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  sub,
  icon,
  emoji,
  color,
  ariaLabel,
  className = '',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  emoji?: string;
  color?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const toggle = () => {
    if (!disabled) onChange(!checked);
  };
  if (label !== undefined) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        className={`ap-row ap-sw-row${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
        onClick={toggle}
      >
        {emoji ? <Emoji e={emoji} size={19} tile={34} color={color} /> : icon}
        <span className="ap-tx">
          <b>{label}</b>
          {sub && <small>{sub}</small>}
        </span>
        <span className={`ap-sw${checked ? ' on' : ''}`} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? '切换开关'}
      disabled={disabled}
      className={`ap-sw${checked ? ' on' : ''}${className ? ` ${className}` : ''}`}
      onClick={toggle}
    />
  );
}

/**
 * iOS 22×22px 圆形勾选框（用于知情同意确认与列表多选，彻底替代浏览器原生方形 checkbox）。
 */
export function IosCheck({
  checked,
  onChange,
  disabled = false,
  tone = 'black',
  children,
  sub,
  ariaLabel,
  className = '',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  tone?: 'black' | 'blue' | 'green';
  children?: ReactNode;
  sub?: ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  const toggle = () => {
    if (!disabled) onChange(!checked);
  };
  const dot = (
    <span className={`ap-check-dot tone-${tone}${checked ? ' on' : ''}`} aria-hidden="true">
      <Check size={13} strokeWidth={3} />
    </span>
  );
  if (children === undefined) {
    return (
      <button
        type="button"
        aria-pressed={checked}
        aria-label={ariaLabel ?? '勾选'}
        disabled={disabled}
        className={`ap-check-only${className ? ` ${className}` : ''}`}
        onClick={toggle}
      >
        {dot}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`ap-check-row${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
      onClick={toggle}
    >
      {dot}
      <span className="ap-check-body">
        <span className="ap-check-title">{children}</span>
        {sub && <small className="ap-check-sub">{sub}</small>}
      </span>
    </button>
  );
}

const SHEET_CLOSE_MS = 320;

/**
 * 悬浮底部面板（Apple Floating Bottom Sheet）：
 * 四周留 8px 悬浮边距、36px 大圆角、顶部 38×5px 拖拽横条、支持 1:1 跟手下拉收起与惯性速度判定。
 */
export function IosSheet({
  open = true,
  title,
  subtitle,
  onClose,
  busy = false,
  footer,
  children,
  className = '',
}: {
  open?: boolean;
  title?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [dy, setDy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const dragRef = useRef<{ y: number; t: number; v: number; last: number; active: boolean } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);

  useEffect(() => {
    if (open) {
      closingRef.current = false;
      setMounted(true);
      setDy(0);
      let done = false;
      const show = () => {
        if (done) return;
        done = true;
        void document.body.offsetHeight;
        setShown(true);
      };
      let r2 = 0;
      const r1 = requestAnimationFrame(() => {
        r2 = requestAnimationFrame(show);
      });
      const t = window.setTimeout(show, 24);
      return () => {
        done = true;
        cancelAnimationFrame(r1);
        cancelAnimationFrame(r2);
        window.clearTimeout(t);
      };
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), SHEET_CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  const requestClose = useCallback(() => {
    if (busy || closingRef.current) return;
    closingRef.current = true;
    setShown(false);
    setDy(0);
    window.setTimeout(() => {
      closingRef.current = false;
      onClose();
    }, SHEET_CLOSE_MS);
  }, [busy, onClose]);

  useEffect(() => {
    if (!mounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted, requestClose]);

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

  const onDown = (e: RPointerEvent, fromHeader: boolean) => {
    if (busy) return;
    if (!fromHeader && (bodyRef.current?.scrollTop ?? 0) > 0) return;
    dragRef.current = { y: e.clientY, t: e.timeStamp, v: 0, last: 0, active: false };
  };
  const onMove = (e: RPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const raw = e.clientY - d.y;
    if (!d.active) {
      if (raw < 8) {
        if (raw < -10) dragRef.current = null;
        return;
      }
      d.active = true;
      setDragging(true);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    const next = raw >= 0 ? raw : raw * 0.16;
    d.v = (next - d.last) / Math.max(1, e.timeStamp - d.t);
    d.last = next;
    d.t = e.timeStamp;
    setDy(next);
  };
  const onUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d?.active) return;
    setDragging(false);
    if (d.last > 108 || d.v > 0.52) {
      requestClose();
    } else {
      setDy(0);
    }
  };

  if (!mounted || typeof document === 'undefined') return null;

  const ariaTitle = typeof title === 'string' ? title : '操作面板';
  return createPortal(
    <div className="ap-sheet-portal" data-no-drawer>
      <button
        type="button"
        aria-label="关闭面板"
        tabIndex={-1}
        className={`ap-sheet-dim${shown ? ' on' : ''}`}
        onClick={requestClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaTitle}
        className={`ap-sheet${shown ? ' on' : ''}${dragging ? ' drag' : ''}${inputFocused ? ' is-input-focus' : ''}${className ? ` ${className}` : ''}`}
        style={shown && dy !== 0 ? { transform: `translateY(${dy}px)` } : undefined}
      >
        <div
          className="ap-grab-area"
          onPointerDown={(e) => onDown(e, true)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <div className="ap-grab" />
          {(title !== undefined || subtitle !== undefined) && (
            <div className="ap-sheet-head">
              <div className="ap-sheet-titles">
                {title !== undefined && <h3>{title}</h3>}
                {subtitle !== undefined && <p>{subtitle}</p>}
              </div>
              <button type="button" className="ap-sheet-x" onClick={requestClose} disabled={busy} aria-label="关闭">
                <X size={17} strokeWidth={2.3} />
              </button>
            </div>
          )}
          {title === undefined && subtitle === undefined && (
            <button
              type="button"
              className="ap-sheet-x ap-sheet-x-float"
              onClick={requestClose}
              disabled={busy}
              aria-label="关闭"
            >
              <X size={17} strokeWidth={2.3} />
            </button>
          )}
        </div>
        <div className="ap-sheet-body" ref={bodyRef}>
          {children}
        </div>
        {footer !== undefined && <div className="ap-sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface IosSelectOption {
  value: string;
  label: string;
  sub?: string;
}

/**
 * iOS 底部选择单（替代原生 <select> 下拉框）：
 * 点击圆角触发器，从底部滑出悬浮列表，右侧带勾选钩。
 */
export function IosSelectSheet({
  value,
  options,
  onChange,
  title = '请选择',
  placeholder = '请选择',
  disabled = false,
  ariaLabel,
  className = '',
}: {
  value: string;
  options: IosSelectOption[];
  onChange: (value: string) => void;
  title?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? title}
        className={`ap-select-btn${!current ? ' is-placeholder' : ''}${className ? ` ${className}` : ''}`}
        onClick={() => setOpen(true)}
      >
        <span>{current ? current.label : placeholder}</span>
        <ChevronsUpDown size={16} strokeWidth={2} className="ap-select-ic" />
      </button>
      {open && (
        <IosSheet title={title} onClose={() => setOpen(false)}>
          <div className="ap-group ap-sheet-group">
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={`ap-row ap-opt-row${active ? ' on' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="ap-tx">
                    <b>{opt.label}</b>
                    {opt.sub && <small>{opt.sub}</small>}
                  </span>
                  {active && <Check size={19} strokeWidth={2.5} className="ap-opt-check" />}
                </button>
              );
            })}
          </div>
        </IosSheet>
      )}
    </>
  );
}

/**
 * iOS 26 液态玻璃分段滑块（Apple UISegmentedControl）：
 * 弹簧位移动画 + 按住拖拽跟手切换 + 动态隐现细分割线。
 */
export function IosSegmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; dragging: boolean } | null>(null);
  const [pressing, setPressing] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const count = Math.max(1, options.length);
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

  const pillStyle = {
    width: `calc((100% - 6px) / ${count})`,
    transform: `translate3d(${visualIdx * 100}%, 0, 0)${pressing ? ' scale(1.015, 1.05)' : ''}`,
  } as CSSProperties;

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`ap-seg${pressing ? ' is-pressing' : ''}${dragIdx !== null ? ' is-dragging' : ''}${className ? ` ${className}` : ''}`}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        dragRef.current = { startX: e.clientX, dragging: false };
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
            // ignore capture errors
          }
        }
        if (d.dragging) setDragIdx(ratioFromClientX(e.clientX));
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
      <span className="ap-seg-pill" style={pillStyle} aria-hidden="true" />
      {options.map((opt, i) => {
        const active = i === activeRounded;
        const showSep = i > 0 && i !== activeRounded && i - 1 !== activeRounded;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={opt.value === value}
            className={`ap-seg-btn${active ? ' on' : ''}`}
            onClick={() => {
              if (opt.value !== value) onChange(opt.value);
            }}
          >
            {i > 0 && <span className={`ap-seg-sep${showSep ? ' show' : ''}`} aria-hidden="true" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * iOS 圆角无边框分组容器（对齐「我的」页 .dm-group 规范）。
 */
export function ApGroup({
  title,
  footer,
  children,
  className = '',
}: {
  title?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`ap-group-wrap${className ? ` ${className}` : ''}`}>
      {title !== undefined && <div className="ap-sec-label">{title}</div>}
      <div className="ap-group">{children}</div>
      {footer !== undefined && <p className="ap-group-foot">{footer}</p>}
    </section>
  );
}

/**
 * iOS 分组行（34px 彩色圆角图标 + 标题副标题 + 右侧值/箭头 + 46px 缩进 0.5px 细分割线）。
 */
export function ApRow({
  emoji,
  color,
  icon,
  title,
  sub,
  value,
  right,
  arrow = false,
  danger = false,
  onClick,
  disabled = false,
  className = '',
}: {
  emoji?: string;
  color?: string;
  icon?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  right?: ReactNode;
  arrow?: boolean;
  danger?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const hasLead = Boolean(emoji || icon);
  const content = (
    <>
      {emoji ? <Emoji e={emoji} size={19} tile={34} color={color} /> : icon}
      <span className="ap-tx">
        <b>{title}</b>
        {sub !== undefined && <small>{sub}</small>}
      </span>
      {(value !== undefined || right !== undefined || arrow) && (
        <span className="ap-rv">
          {value}
          {right}
          {arrow && <ChevronRight size={18} strokeWidth={2} className="ap-chev" />}
        </span>
      )}
    </>
  );
  const cls = `ap-row${!hasLead ? ' no-lead' : ''}${danger ? ' is-danger' : ''}${className ? ` ${className}` : ''}`;
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} disabled={disabled}>
        {content}
      </button>
    );
  }
  return <div className={cls}>{content}</div>;
}

/** Apple 实心蓝圆 (i) Learn more... 信息展开链接 */
export function AppleInfoLink({
  label = '了解更多…',
  note,
  onClick,
}: {
  label?: ReactNode;
  note?: ReactNode;
  onClick?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="ap-info-link"
        aria-expanded={note ? open : undefined}
        onClick={() => {
          if (note) setOpen((v) => !v);
          onClick?.();
        }}
      >
        <i className="ap-info-dot" aria-hidden="true">
          i
        </i>
        <span>{label}</span>
      </button>
      {note && open && <p className="ap-info-note">{note}</p>}
    </div>
  );
}
