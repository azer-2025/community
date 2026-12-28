/**
 * 居民端统一请求（docs/frontend.md 第 2 节）。各服务的接口类型写在自己目录的 api.ts，请求都走这里的 api()。
 * 居民令牌的获取、401 后重新走公众号授权由 A 在 A3-06 接上：收到 401 时这里通知 onUnauthorized 的监听者。
 */

import { useSyncExternalStore } from 'react';
import { confirmCost, showReceipt } from '../points/confirm';

const TOKEN_KEY = 'hys-resident-token';
const SESSION_EVENT = 'hys-resident-session';
const TIMEOUT_MS = 20_000;
const GET_CACHE_MAX = 240;

/** 内存级 GET 响应缓存（切账号/退出/401/敏感操作时自动清空，写操作自动失效同模块前缀） */
const getCache = new Map<string, { data: unknown; at: number }>();
const inFlightGets = new Map<string, Promise<unknown>>();
const cacheClearListeners = new Set<() => void>();

export function currentAuthKey(): string {
  return kidsTokenStore.get() || tokenStore.get() || 'anon';
}

export function onCacheClear(fn: () => void) {
  cacheClearListeners.add(fn);
  return () => {
    cacheClearListeners.delete(fn);
  };
}

export function clearApiCache() {
  getCache.clear();
  inFlightGets.clear();
  for (const fn of cacheClearListeners) fn();
}

export function peekApiCache<T>(path: string): T | undefined {
  const hit = getCache.get(`${currentAuthKey()}::${path}`);
  return hit ? (hit.data as T) : undefined;
}

function apiPrefixOf(path: string): string {
  const clean = path.split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  if (parts.length >= 2 && parts[0] === 'api') {
    if (parts[1] === 'resident' && parts.length >= 3) return `/api/resident/${parts[2]}`;
    return `/api/${parts[1]}`;
  }
  return clean;
}

function invalidateApiPrefix(path: string) {
  const prefix = apiPrefixOf(path);
  const authPrefix = `${currentAuthKey()}::`;
  for (const key of Array.from(getCache.keys())) {
    if (!key.startsWith(authPrefix)) continue;
    const url = key.slice(authPrefix.length);
    if (
      url.startsWith(prefix) ||
      (prefix === '/api/payments' && (url.startsWith('/api/bills') || url.startsWith('/api/points')))
    ) {
      getCache.delete(key);
    }
  }
}

/** 权限收回、退租或退出登录时，立即清空本地缓存的家庭守护、家庭私档与绑房敏感草稿状态 */
export function clearSensitiveCache(includeBindDraft = false) {
  clearApiCache();
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (
        k &&
        (k.startsWith('hys-family-care-') ||
          k.startsWith('hys-vault-cache-') ||
          (includeBindDraft && k.startsWith('hys-bind-')))
      ) {
        keys.push(k);
      }
    }
    for (const k of keys) sessionStorage.removeItem(k);
    localStorage.removeItem('hys-care-selected-elder');
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (t: string) => {
    clearApiCache();
    localStorage.setItem(TOKEN_KEY, t);
    window.dispatchEvent(new Event(SESSION_EVENT));
  },
  clear: () => {
    clearSensitiveCache(true);
    localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event(SESSION_EVENT));
  },
};

function subscribeResident(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === TOKEN_KEY || event.key === null) listener();
  };
  window.addEventListener(SESSION_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SESSION_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const useResidentToken = () => useSyncExternalStore(subscribeResident, tokenStore.get);

/**
 * 儿童模式（D-207）：家长在这台手机上开启后，居民令牌删掉、换成儿童令牌，之后的请求都带儿童令牌。
 * 儿童令牌只能用儿童能用的服务，别的服务的接口会返回 401。
 */
const KIDS_TOKEN_KEY = 'hys-kids-token';
export const kidsTokenStore = {
  get: () => localStorage.getItem(KIDS_TOKEN_KEY) ?? '',
  enter: (t: string) => {
    clearSensitiveCache(true);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.setItem(KIDS_TOKEN_KEY, t);
    window.dispatchEvent(new Event(SESSION_EVENT));
  },
  leave: () => {
    clearApiCache();
    localStorage.removeItem(KIDS_TOKEN_KEY);
    window.dispatchEvent(new Event(SESSION_EVENT));
  },
};

function subscribeKids(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KIDS_TOKEN_KEY || event.key === null) listener();
  };
  window.addEventListener(SESSION_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SESSION_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const useKidsToken = () => useSyncExternalStore(subscribeKids, kidsTokenStore.get);

export class ApiError extends Error {
  constructor(
    /** HTTP 状态码；0 表示没连上（断网、超时） */
    public status: number,
    message: string,
    /** 错误码（docs/resident-api.md「错误码」）：not_found、not_bound、pilot_not_open…；没连上是 network */
    public code = '',
    /** 后端附带的结构化补充字段（如试点时段、值班电话） */
    public detail?: unknown,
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

/** 中台出错统一返回 {code, message, detail}（A3-09），message 是给人看的中文 */
interface ErrorBody {
  code?: string;
  message?: string;
  detail?: unknown;
}

export async function apiResponse(
  path: string,
  init: RequestInit & { json?: unknown; timeoutMs?: number } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  const savedLang = (() => {
    try {
      return localStorage.getItem('hys-lang') === 'en-US' ? 'en-US' : 'zh-CN';
    } catch {
      return 'zh-CN';
    }
  })();
  if (!headers.has('Accept-Language')) headers.set('Accept-Language', savedLang);
  const residentToken = tokenStore.get();
  const token = kidsTokenStore.get() || residentToken;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      body,
      signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    });
  } catch (e) {
    // 调用方自己取消的请求原样抛出，由调用方处理
    if (init.signal?.aborted) throw e;
    const timeout = e instanceof DOMException && e.name === 'TimeoutError';
    throw new ApiError(0, timeout ? '网络有点慢，请稍后再试' : '网络连不上，请检查网络后再试', 'network');
  }
  if (res.status === 401) {
    if (residentToken && !kidsTokenStore.get()) tokenStore.clear();
    for (const fn of unauthorizedListeners) fn();
  }
  if (!res.ok) {
    const data: ErrorBody = await res.json().catch(() => ({}));
    if ((res.status === 403 || res.status === 404) && data.code !== 'pilot_not_open') {
      clearSensitiveCache(false);
    }
    if (res.status === 428 && data.code === 'points_confirm' && !headers.has('X-Points-Key') && !kidsTokenStore.get()) {
      const quote = await confirmCost(data.detail);
      if (!quote) throw new ApiError(428, '已取消，本次不扣积分', 'points_cancel');
      if (tokenStore.get() !== residentToken || kidsTokenStore.get()) throw new ApiError(401, '账号已切换，请重新操作');
      headers.set('X-Points-Key', quote.key);
      headers.set('X-Points-Quote', quote.quote);
      return apiResponse(path, { ...init, headers });
    }
    const fallback = res.status >= 500 ? '服务暂时出了点问题，请稍后再试' : '请求没有成功';
    throw new ApiError(res.status, data.message || fallback, data.code ?? '', data.detail);
  }
  if (res.headers.has('X-Points-Spent') && residentToken === tokenStore.get()) {
    showReceipt(Number(res.headers.get('X-Points-Spent')), Number(res.headers.get('X-Points-Balance')));
  }
  return res;
}

export async function api<T = unknown>(
  path: string,
  init: RequestInit & { json?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const cacheable = method === 'GET' && init.cache !== 'no-store' && !path.includes('/vault');
  const cacheKey = cacheable ? `${currentAuthKey()}::${path}` : '';

  if (cacheable && !init.signal) {
    const running = inFlightGets.get(cacheKey);
    if (running) return running as Promise<T>;
  }

  const run = async (): Promise<T> => {
    const res = await apiResponse(path, init);
    if (method !== 'GET') invalidateApiPrefix(path);
    // 204（删除、标已读这类）没有正文
    if (res.status === 204) return undefined as T;
    const data = (await res.json()) as T;
    if (cacheable) {
      if (getCache.size >= GET_CACHE_MAX) {
        const oldest = getCache.keys().next().value;
        if (oldest) getCache.delete(oldest);
      }
      getCache.delete(cacheKey);
      getCache.set(cacheKey, { data, at: Date.now() });
    }
    return data;
  };

  if (cacheable && !init.signal) {
    const promise = run().finally(() => {
      inFlightGets.delete(cacheKey);
    });
    inFlightGets.set(cacheKey, promise);
    return promise;
  }
  return run();
}
