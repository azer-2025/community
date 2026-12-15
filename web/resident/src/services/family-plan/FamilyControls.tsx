import { Check, X } from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
    <div className="ap-sheet-portal fp-controls-portal" data-no-drawer>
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
        className={`ap-sheet${shown ? ' on' : ''}${dragging ? ' drag' : ''}${className ? ` ${className}` : ''}`}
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
