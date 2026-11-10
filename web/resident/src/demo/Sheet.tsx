import { X } from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';

/** 关掉动画放完再卸载；和 .dm-psheet 的 transition 一致 */
const CLOSE_MS = 420;

/**
 * 从底部升起的详情面板（政策详情、服务详情）：几乎占满屏，顶上留一截看得到下面的页面，像 iOS 的 page sheet。
 * 拖顶部把手往下拉、或者在内容滚到顶时继续往下拉，都能关；松手按距离和速度决定关不关。
 */
export default function Sheet({
  title,
  onClose,
  children,
  fit,
}: {
  title: string;
  onClose: () => void;
  /** 内容；写成函数时拿到 close，内容里办完事（比如提交成功）可以带动画关掉面板 */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** true：高度跟内容走（内容少的，比如服务详情）；默认几乎占满屏 */
  fit?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ y: number; t: number; v: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);

  const dismiss = () => {
    setShown(false);
    setDy(0);
    window.setTimeout(onClose, CLOSE_MS);
  };
  const down = (e: RPointerEvent) => {
    // 内容没滚到顶时，往下拉是在滚内容，不是关面板
    if ((body.current?.scrollTop ?? 0) > 0 && !(e.target as HTMLElement).closest('.dm-psheet-h')) return;
    drag.current = { y: e.clientY, t: e.timeStamp, v: 0 };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const next = Math.max(0, e.clientY - d.y);
    if (next > 6 && !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId))
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    d.v = (next - dy) / Math.max(1, e.timeStamp - d.t);
    d.t = e.timeStamp;
    setDy(next);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && (dy > 140 || d.v > 0.6)) dismiss();
    else setDy(0);
  };

  return (
    <>
      <button aria-label="关闭" className={`dm-dim dm-dim-hi${shown ? ' on' : ''}`} onClick={dismiss} />
      <div
        className={`dm-psheet${fit ? ' fit' : ''}${shown ? ' on' : ''}${drag.current ? ' drag' : ''}`}
        style={shown && dy ? { transform: `translateY(${dy}px)` } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        role="dialog"
        aria-label={title}
      >
        <div className="dm-psheet-h">
          <div className="dm-grab" />
          <h3>{title}</h3>
          <button className="dm-cb dm-glass dm-cb-s" aria-label="关闭" onClick={dismiss}>
            <X size={20} />
          </button>
        </div>
        <div className="dm-psheet-b" ref={body}>
          {typeof children === 'function' ? children(dismiss) : children}
        </div>
      </div>
    </>
  );
}
