import type { Board } from '../api/shop';
import { yuan } from './ui';

/** 订单汇总（api/shop.ts 的 Board）在页面、对话、日报里的几种写法 */

/** 分 → 「¥12.5」 */
export const fen = (n: number) => yuan(Math.round(n) / 100);

/** 「比昨天这时候多 12%」（和昨天同一时刻以前的单数比）；昨天这时候还没单时空着 */
export function trend(v: number | null): string {
  if (v === null) return '';
  return v >= 0 ? `比昨天这时候多 ${v}%` : `比昨天这时候少 ${-v}%`;
}

/** 「8:00–9:00」 */
export const hourSpan = (h: number) => `${h}:00–${h + 1}:00`;

/** 2026-11-05 → 「11/5」 */
export function dayLabel(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}/${d}`;
}

/** ISO 时间 → 「08:05」（手机的时区） */
export function clock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const countOf = (b: Board, status: string) => b.orders.filter((o) => o.status === status).length;
