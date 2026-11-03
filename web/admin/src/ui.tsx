import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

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
  extra,
  children,
  className = '',
  pad = true,
}: {
  title?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || extra) && (
        <div className="card-head">
          <h2>{title}</h2>
          {extra}
        </div>
      )}
      <div className={pad ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

type Tone = 'gray' | 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'teal' | 'pink' | 'brand';
export function Badge({ tone = 'gray', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`badge t-${tone}`}>
      {dot && <i className="dot" />}
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  // 白色底块是一个单独的元素，量出选中按钮的位置后滑过去；按钮文字宽度变了（如带数量）也重新量
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const on = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!on) return setThumb(null);
      const next = { x: on.offsetLeft, w: on.offsetWidth };
      setThumb((t) => (t && t.x === next.x && t.w === next.w ? t : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const b of box.children) ro.observe(b);
    return () => ro.disconnect();
  });
  return (
    <div className="seg" role="tablist" ref={ref}>
      {thumb && <i className="seg-thumb" style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} />}
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children = '暂无数据' }: { children?: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** 列表底部分页：「共 N 户 · 第 x / y 页」+ 上一页 / 下一页。只有一页时不显示。 */
export function Pager({
  page,
  size,
  total,
  unit = '条',
  onChange,
}: {
  page: number;
  size: number;
  total: number;
  unit?: string;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span>
        共 {total} {unit} · 第 {page} / {pages} 页
      </span>
      <button className="btn sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={15} />
        上一页
      </button>
      <button className="btn sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

/** 加载很快时不闪「加载中」：延迟 300ms 才淡入。 */
export function Loading() {
  return (
    <div className="empty loading">
      <span className="spinner" /> 加载中
    </div>
  );
}

/* ---------- 弹窗 ---------- */
const ClosingCtx = createContext(false);

/**
 * 让条件渲染的弹窗有退场动画：`<Presence>{open && <XxxDialog />}</Presence>`。
 * 条件变假时先把上一次的内容留 200ms 并标记为关闭中（弹窗播放退场动画），再真正卸载。
 */
export function Presence({ children }: { children: ReactNode }) {
  const shown = Boolean(children);
  const last = useRef<ReactNode>(null);
  const [, rerender] = useState(0);
  if (shown) last.current = children;
  const closing = !shown && last.current !== null;
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => {
      last.current = null;
      rerender((n) => n + 1);
    }, 200);
    return () => clearTimeout(t);
  }, [closing]);
  return <ClosingCtx.Provider value={closing}>{shown ? children : last.current}</ClosingCtx.Provider>;
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 520,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const closing = useContext(ClosingCtx);
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closing]);
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭只是鼠标快捷方式，键盘用 Esc（上面已监听）
    <div
      className={`modal-mask${closing ? ' closing' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal" style={{ width }} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Field({
  label,
  hint,
  children,
  wide,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: 输入控件由调用方作为 children 传入，包在 label 里
    <label className={`field${wide ? ' wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Stat({
  label,
  value,
  unit,
  foot,
  tone,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  foot?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className={`stat${tone ? ` t-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <strong>
        {value}
        {unit && <small>{unit}</small>}
      </strong>
      {foot && <span className="stat-foot">{foot}</span>}
    </div>
  );
}

/* ---------- 轻提示 ---------- */
type ToastItem = { id: number; text: string; kind: 'ok' | 'err'; leaving?: boolean };
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++seq.current;
    setItems((s) => [...s, { id, text, kind }]);
    const stay = kind === 'err' ? 4200 : 2400;
    setTimeout(() => setItems((s) => s.map((t) => (t.id === id ? { ...t, leaving: true } : t))), stay);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), stay + 200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}${t.leaving ? ' leaving' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** 拉数据的小钩子：返回 [data, reload, error]。 */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []): [T | undefined, () => void, string] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 由调用方传入 deps 决定何时重新加载
  useEffect(() => {
    let alive = true;
    loader().then(
      (d) => {
        if (alive) {
          setData(d);
          setError('');
        }
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [data, useCallback(() => setTick((t) => t + 1), []), error];
}
