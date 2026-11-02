const TOKEN_KEY = 'hys-admin-token';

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

function detailMessage(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    // FastAPI 校验错误：取第一条
    const first = detail[0] as { msg?: string; loc?: string[] };
    return first?.msg
      ? `${first.loc?.slice(-1)[0] ?? ''} ${first.msg.replace(/^Value error, /, '')}`.trim()
      : '提交的内容有误';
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
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  // 浏览器在 click 之后才异步开始读取 blob；同步撤销会让下载丢掉文件名甚至失败
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
