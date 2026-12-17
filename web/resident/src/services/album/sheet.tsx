import { type ReactNode, useEffect, useRef } from 'react';
import { IosSheet } from './AlbumControls';

/** 底部弹层：统一走全局悬浮圆角 IosSheet（支持顶部横条跟手下拉收起与弹簧进出场）。busy 时锁定关闭。 */
export function Sheet({
  title,
  onClose,
  busy,
  className,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <IosSheet title={title} onClose={onClose} busy={busy} className={className}>
      {children}
    </IosSheet>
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
