const pad = (n: number) => String(n).padStart(2, '0');

export function fmtTime(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${withYear ? `${d.getFullYear()}-` : ''}${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const sec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return '刚刚';
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

/** 距离截止时间：正数为剩余，负数为已超时。 */
export function dueText(iso: string): string {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  const abs = Math.abs(min);
  const text =
    abs < 60
      ? `${abs} 分钟`
      : abs < 1440
        ? `${Math.floor(abs / 60)} 小时 ${abs % 60} 分`
        : `${Math.floor(abs / 1440)} 天`;
  return min < 0 ? `超时 ${text}` : `剩 ${text}`;
}

export const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/** datetime-local 输入框的值 ⇄ ISO */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(v: string): string | null {
  return v ? new Date(v).toISOString() : null;
}

export function maskPhone(p: string): string {
  return p.length === 11 ? `${p.slice(0, 3)}****${p.slice(7)}` : p;
}
