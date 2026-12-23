const pad = (n: number) => String(n).padStart(2, '0');

export function fmtTime(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${withYear ? `${d.getFullYear()}-` : ''}${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 今天的只显示时:分，不是今天的带上日期（11-02 14:17），跨天交接时分得清。 */
export function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString()
    ? clock
    : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock}`;
}

/** 从 iso 到现在过了多久，如「5 分钟」「3 小时」；不到 1 分钟返回空串。 */
export function since(iso: string): string {
  const sec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return '';
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时`;
  return `${Math.floor(sec / 86400)} 天`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = since(iso);
  return s ? `${s}前` : '刚刚';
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
