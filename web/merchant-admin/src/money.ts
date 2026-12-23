/** 金额：接口里都是分，页面显示成元。 */
export function yuan(fen: number | null | undefined): string {
  if (fen === null || fen === undefined) return '—';
  const v = fen / 100;
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 带 ¥ 的金额。 */
export function money(fen: number | null | undefined): string {
  return fen === null || fen === undefined ? '—' : `¥${yuan(fen)}`;
}

/** 百分比（接口给小数，如 0.15）。 */
export function pct(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return `${Math.round(v * 100)}%`;
}

/** yyyy-mm-dd → 11月12日 */
export function md(day: string | null | undefined): string {
  if (!day) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? `${Number(m[2])}月${Number(m[3])}日` : day;
}

/** yyyy-mm-dd → 11-12 */
export function shortDay(day: string): string {
  return day.length >= 10 ? `${day.slice(5, 7)}-${day.slice(8, 10)}` : day;
}

/** 今天（北京时间）的 yyyy-mm-dd。 */
export function today(): string {
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

/** yyyy-mm-dd 加减天数，返回 yyyy-mm-dd。 */
export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
