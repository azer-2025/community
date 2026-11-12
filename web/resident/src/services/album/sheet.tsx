import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** 底部弹层：从下面滑上来，点外面或右上角关。busy 时关不掉（正在提交）。 */
export function Sheet({
  title,
  onClose,
  busy,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);
  return (
    <div className={`album-mask${shown ? ' on' : ''}`}>
      <button
        type="button"
        className="album-mask-bg"
        tabIndex={-1}
        aria-label="关闭"
        onClick={busy ? undefined : onClose}
      />
      <div className="album-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="album-sheet-x" onClick={onClose} disabled={busy} aria-label="关闭">
          <X size={20} />
        </button>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** 每隔 ms 毫秒调一次 fn，active 为 false 时停。页面切走自动停。 */
export function usePoll(fn: () => void, active: boolean, ms = 2500) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => ref.current(), ms);
    return () => window.clearInterval(t);
  }, [active, ms]);
}

/** 2026-11-18T10:00:00+08:00 → 11月18日 */
export function monthDay(iso: string) {
  const [, m, d] = iso.match(/^\d{4}-(\d{2})-(\d{2})/) ?? [];
  return `${Number(m)}月${Number(d)}日`;
}

export const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));
