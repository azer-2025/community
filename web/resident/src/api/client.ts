/**
 * 居民端统一请求（docs/frontend.md 第 2 节）。各服务的接口类型写在自己目录的 api.ts，请求都走这里的 api()。
 * 居民令牌的获取、401 后重新走公众号授权由 A 在 A3-06 接上：收到 401 时这里通知 onUnauthorized 的监听者。
 */

const TOKEN_KEY = 'hys-resident-token';
const TIMEOUT_MS = 20_000;

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/**
 * 儿童模式（D-207）：家长在这台手机上开启后，居民令牌删掉、换成儿童令牌，之后的请求都带儿童令牌。
 * 儿童令牌只能用儿童能用的服务，别的服务的接口会返回 401。
 */
const KIDS_TOKEN_KEY = 'hys-kids-token';
export const kidsTokenStore = {
  get: () => localStorage.getItem(KIDS_TOKEN_KEY) ?? '',
  enter: (t: string) => {
    tokenStore.clear();
    localStorage.setItem(KIDS_TOKEN_KEY, t);
  },
  leave: () => localStorage.removeItem(KIDS_TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    /** HTTP 状态码；0 表示没连上（断网、超时） */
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
    const first = detail[0] as { msg?: string };
    return first?.msg ? first.msg.replace(/^Value error, /, '') : '填写的内容有误';
  }
  return '';
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = kidsTokenStore.get() || tokenStore.get();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, body, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    // 调用方自己取消的请求原样抛出，由调用方处理
    if (init.signal?.aborted) throw e;
    const timeout = e instanceof DOMException && e.name === 'TimeoutError';
    throw new ApiError(0, timeout ? '网络有点慢，请稍后再试' : '网络连不上，请检查网络后再试');
  }
  if (res.status === 401) for (const fn of unauthorizedListeners) fn();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = detailMessage((data as { detail?: unknown }).detail);
    throw new ApiError(res.status, msg || (res.status >= 500 ? '服务暂时出了点问题，请稍后再试' : '请求没有成功'));
  }
  // 204（删除、标已读这类）没有正文
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
