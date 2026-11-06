// 和后台的 hys-admin-token 分开：同一台电脑可以同时登录两边
const TOKEN_KEY = 'hys-enterprise-token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
export function onUnauthorized(fn: Listener) {
  unauthorizedListeners.add(fn);
  return () => {
    unauthorizedListeners.delete(fn);
  };
}

/** FastAPI 的字段校验错误（422）是英文，按错误类型换成中文；页面自己的表单校验会先拦下大部分情况。 */
const VALIDATION: Record<string, (ctx: Record<string, unknown>) => string> = {
  missing: () => '有必填项没有填写',
  string_too_short: (c) => `有一项至少要填 ${c.min_length} 个字`,
  string_too_long: (c) => `有一项最多 ${c.max_length} 个字`,
  string_pattern_mismatch: () => '有一项格式不对（如手机号要 11 位）',
  too_short: (c) => `至少要选 ${c.min_length} 项`,
  greater_than_equal: (c) => `有一项不能小于 ${c.ge}`,
  less_than_equal: (c) => `有一项不能大于 ${c.le}`,
  int_parsing: () => '有一项要填数字',
};

function detailMessage(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] as { type?: string; msg?: string; ctx?: Record<string, unknown> };
    const zh = first?.type ? VALIDATION[first.type] : undefined;
    if (zh) return `提交的内容有误：${zh(first.ctx ?? {})}`;
    // 自定义校验（field_validator）的提示本来就是中文
    return first?.msg?.startsWith('Value error, ') ? first.msg.slice(13) : '提交的内容有误，请检查后再提交';
  }
  return '请求失败';
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenStore.get();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers, body });
  if (res.status === 401) for (const fn of unauthorizedListeners) fn();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, detailMessage((data as { detail?: unknown }).detail) || `请求失败（${res.status}）`);
  }
  return res.json() as Promise<T>;
}

/** 带登录令牌下载文件（导出 CSV / Excel），文件名优先取 RFC 5987 的中文名。 */
export async function download(path: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, detailMessage((data as { detail?: unknown }).detail));
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const name = utf8 ? decodeURIComponent(utf8) : (/filename=([^;]+)/.exec(disposition)?.[1] ?? 'export.csv');
  saveFile(await res.blob(), name);
}

/** 把浏览器里生成的内容存成文件（如导入时下载有错的行）。 */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  // 浏览器在 click 之后才异步开始读取 blob；同步撤销会让下载丢掉文件名甚至失败
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
