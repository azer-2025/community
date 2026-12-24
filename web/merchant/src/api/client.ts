/** 商户端请求（docs/merchant.md 第 1 节）：商户令牌存 hys-merchant-token，和后台的 hys-admin-token 分开。 */
const TOKEN_KEY = 'hys-merchant-token';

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

/** FastAPI 的字段校验错误：自定义校验（field_validator）的提示是中文，原样给出；其余换成通用说法。 */
function detailMessage(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: string };
    return first?.msg?.startsWith('Value error, ') ? first.msg.slice(13) : '填写的内容有误，请检查后再提交';
  }
  return '';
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
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, body });
  } catch {
    throw new ApiError(0, '网络连不上，请检查网络后再试');
  }
  if (res.status === 401 && token) for (const fn of unauthorizedListeners) fn();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = detailMessage((data as { detail?: unknown }).detail);
    throw new ApiError(res.status, msg || (res.status >= 500 ? '服务暂时出了点问题，请稍后再试' : '请求没有成功'));
  }
  return res.json() as Promise<T>;
}

/** SSE 这类长连接：只检查响应头和状态，正文由调用方按流读取。 */
export async function apiStreamResponse(path: string, signal: AbortSignal): Promise<Response> {
  const headers = new Headers({ Accept: 'text/event-stream' });
  const token = tokenStore.get();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(path, { headers, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError(0, '网络连不上，请检查网络后再试');
  }
  if (res.status === 401 && token) for (const fn of unauthorizedListeners) fn();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = detailMessage((data as { detail?: unknown }).detail);
    throw new ApiError(res.status, msg || (res.status >= 500 ? '服务暂时出了点问题，请稍后再试' : '请求没有成功'));
  }
  return res;
}
