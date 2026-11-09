const pad = (n: number) => String(n).padStart(2, '0');

/** 11-06 09:30；withYear 时带年份。接口给的是 UTC（Z 结尾），按浏览器时区显示。 */
export function fmtTime(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${withYear ? `${d.getFullYear()}-` : ''}${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 文件大小：0.8 MB、650 MB */
export const mb = (n: number) => `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;

/** 文件大小，小文件用 KB：36 KB、1.2 MB、650 MB（企业知识库的文档大多不到 1 MB） */
export const fileSize = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : mb(n));
