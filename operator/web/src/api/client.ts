const TOKEN_KEY = 'hys-operator-token';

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

const unauthorized = new Set<() => void>();
export function onUnauthorized(fn: () => void) {
  unauthorized.add(fn);
  return () => {
    unauthorized.delete(fn);
  };
}

function message(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: string; type?: string };
    if (first?.type === 'missing') return '有必填项没有填写';
    if (first?.type === 'string_too_short') return '有必填项没有填写';
    return first?.msg ? first.msg.replace(/^Value error, /, '') : '填写的内容有误';
  }
  return '';
}

/** 所有请求都走这里：带登录令牌；出错抛 ApiError（页面上显示 message）。 */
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
    throw new ApiError(0, '连不上服务器，请检查网络或服务是否启动');
  }
  if (res.status === 401 && token) {
    tokenStore.clear();
    for (const fn of unauthorized) fn();
  }
  if (!res.ok) {
    let msg = '';
    try {
      msg = message((await res.json()).detail);
    } catch {
      msg = '';
    }
    throw new ApiError(res.status, msg || `请求失败（${res.status}）`);
  }
  return res.json() as Promise<T>;
}

/** 下载文件（导出 Excel）：带令牌拿到文件再触发保存。 */
export async function download(path: string, fallbackName: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  if (!res.ok) throw new ApiError(res.status, '导出失败');
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
