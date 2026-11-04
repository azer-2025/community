import { X } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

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

/** 在 Presence 里的自定义浮层（如侧边抽屉）用它判断是否正在退场。 */
export function useClosing() {
  return useContext(ClosingCtx);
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
