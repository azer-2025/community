import { Inbox, X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../api/client';

/** 列表行这类非按钮元素可点击时用：鼠标点、键盘 Enter 都能触发 */
export function press(fn: () => void) {
  return {
    onClick: fn,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') fn();
    },
    tabIndex: 0,
  };
}

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  hint,
  extra,
  children,
  flush,
  className = '',
}: {
  title?: ReactNode;
  hint?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || extra) && (
        <div className="card-head">
          <h2>
            {title}
            {hint && <span className="hint">{hint}</span>}
          </h2>
          {extra}
        </div>
      )}
      <div className={flush ? 'card-flush' : 'card-body'}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  unit,
  foot,
  icon,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  foot?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="card stat">
      <div className="stat-main">
        <span className="stat-label">{label}</span>
        <strong className="stat-value">
          {value}
          {unit && <small>{unit}</small>}
        </strong>
        {foot && <span className="stat-foot">{foot}</span>}
      </div>
      {icon && <span className="stat-ic">{icon}</span>}
    </div>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty">
      {icon ?? <Inbox size={28} strokeWidth={1.6} />}
      <span>{children}</span>
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading">
      <span className="spinner" />
    </div>
  );
}

/** 拿数据：返回数据、出错信息、重新加载。出错不吞，页面上显示。 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  // biome-ignore lint/correctness/useExhaustiveDependencies: deps 由调用方给出，tick 用来手动刷新
  useEffect(() => {
    let alive = true;
    fnRef.current().then(
      (d) => {
        if (alive) {
          setData(d);
          setError('');
        }
      },
      (e: unknown) => alive && setError(e instanceof ApiError ? e.message : '加载失败'),
    );
    return () => {
      alive = false;
    };
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload, setData };
}

export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="empty">
      <span className="danger-text">{error}</span>
      <button className="btn sm" onClick={onRetry}>
        重试
      </button>
    </div>
  );
}

/* ---------- 轻提示 ---------- */
type ToastItem = { id: number; text: string; err?: boolean };
const ToastCtx = createContext<(text: string, err?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const show = useCallback((text: string, err = false) => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l, { id, text, err }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), err ? 4200 : 2400);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {createPortal(
        <div className="toasts" aria-live="polite">
          {items.map((t) => (
            <div key={t.id} className={`toast${t.err ? ' err' : ''}`}>
              {t.text}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

/** 提交操作：成功提示，失败把后端给的原因提示出来。 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const r = await fn();
        if (ok) toast(ok);
        return r;
      } catch (e) {
        toast(e instanceof Error ? e.message : '操作失败', true);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, run };
}

/* ---------- 弹窗、侧滑 ---------- */
function useClosing(onClose: () => void, ms = 170) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, ms);
  }, [onClose, ms]);
  return { closing, close };
}

function useEsc(fn: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && fn();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [fn]);
}

export function Modal({
  title,
  children,
  footer,
  onClose,
  width,
}: {
  title: ReactNode;
  children: ReactNode;
  footer?: (close: () => void) => ReactNode;
  onClose: () => void;
  width?: number;
}) {
  const { closing, close } = useClosing(onClose);
  useEsc(close);
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭弹窗，键盘用 Esc 关闭
    <div className={`mask${closing ? ' closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" style={width ? { width } : undefined}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" aria-label="关闭" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer(close)}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Sheet({
  title,
  children,
  footer,
  onClose,
  width,
  extra,
}: {
  title: ReactNode;
  children: ReactNode;
  footer?: (close: () => void) => ReactNode;
  onClose: () => void;
  width?: number;
  extra?: ReactNode;
}) {
  const { closing, close } = useClosing(onClose, 200);
  useEsc(close);
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭侧滑，键盘用 Esc 关闭
    <div
      className={`sheet-mask${closing ? ' closing' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        style={width ? { width: `min(${width}px, 92vw)` } : undefined}
      >
        <div className="sheet-head">
          <h3>{title}</h3>
          {extra}
          <button className="icon-btn" aria-label="关闭" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer(close)}</div>}
      </aside>
    </div>,
    document.body,
  );
}

/** 确认框：危险操作前问一句；need 为真时要填原因。 */
export function Confirm({
  title,
  text,
  okText = '确定',
  danger,
  need,
  onOk,
  onClose,
}: {
  title: string;
  text: ReactNode;
  okText?: string;
  danger?: boolean;
  need?: string;
  onOk: (reason: string) => Promise<unknown> | undefined;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={460}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className={`btn ${danger ? 'danger' : 'primary'}`}
            disabled={busy || (!!need && !reason.trim())}
            onClick={async () => {
              setBusy(true);
              const r = await onOk(reason.trim());
              setBusy(false);
              if (r !== undefined) close();
            }}
          >
            {okText}
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="sub">{text}</div>
        {need && (
          <div className="field">
            <label className="req" htmlFor="confirm-reason">
              {need}
            </label>
            <textarea
              id="confirm-reason"
              className="textarea"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------- 小控件 ---------- */
export function Seg<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; count?: number }[];
}) {
  return (
    <div className="seg" role="tablist">
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          className={value === it.value ? 'on' : ''}
          onClick={() => onChange(it.value)}
        >
          {it.label}
          {it.count !== undefined && <span className="count">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function UTabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
}) {
  return (
    <div className="utabs" role="tablist">
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          className={value === it.value ? 'on' : ''}
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={`switch${on ? ' on' : ''}`}
      onClick={() => onChange(!on)}
    />
  );
}

export function Field({
  label,
  required,
  help,
  children,
  full,
  htmlFor,
}: {
  label: string;
  required?: boolean;
  help?: ReactNode;
  children: ReactNode;
  full?: boolean;
  htmlFor?: string;
}) {
  return (
    <div className={`field${full ? ' full' : ''}`}>
      <label className={required ? 'req' : ''} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {help && <span className="help">{help}</span>}
    </div>
  );
}

/** 多选小圆角按钮组 */
export function MultiChips<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  value: T[];
  onChange: (v: T[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="chips">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            type="button"
            key={String(o.value)}
            className={`chip${on ? ' on' : ''}`}
            aria-pressed={on}
            disabled={disabled || o.disabled}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Pager({
  page,
  size,
  total,
  onPage,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <span>
        共 {total} 条 · 第 {page}/{pages} 页
      </span>
      <button className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        上一页
      </button>
      <button className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        下一页
      </button>
    </div>
  );
}

/** 智能体状态：上线绿、灰度橙、测试蓝、草稿 / 下线 / 归档灰 */
export function AgentStatus({ status, name, enabled = true }: { status: string; name: string; enabled?: boolean }) {
  if (!enabled) return <span className="tag danger">已紧急关停</span>;
  const cls =
    { online: 'ok', gray: 'warn', testing: 'solid', draft: 'dim', offline: 'dim', archived: 'dim' }[status] ?? '';
  return <span className={`tag ${cls}`}>{name}</span>;
}

export function Bar({ value, max }: { value: number; max: number }) {
  return (
    <div className="bar-track">
      <div className="bar-fill" style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} />
    </div>
  );
}
