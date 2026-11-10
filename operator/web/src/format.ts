const TZ = 'Asia/Shanghai';

/** 接口时间是 UTC（带 Z），按北京时间显示。 */
export function dt(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('zh-CN', {
    timeZone: TZ,
    year: withYear ? 'numeric' : undefined,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${withYear ? `${g('year')}-` : ''}${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return dt(iso, true).slice(0, 10);
}

export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
export const n = (x: number) => x.toLocaleString('zh-CN');

/** 和上期比：返回「+12.3%」「-4.0%」 */
export function delta(cur: number, prev: number): { text: string; up: boolean } | null {
  if (!prev) return null;
  const d = (cur - prev) / prev;
  return { text: `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}%`, up: d >= 0 };
}
