import { useCallback, useEffect, useState } from 'react';
import { currentAuthKey, onCacheClear } from '../api/client';

const LOAD_CACHE_MAX = 200;
const loadCache = new Map<string, unknown>();

onCacheClear(() => {
  loadCache.clear();
});

function buildLoadKey(loader: () => Promise<unknown>, deps: unknown[]): string | null {
  try {
    const loc = typeof window !== 'undefined' ? window.location.pathname + window.location.search : '';
    if (loc.includes('/vault')) return null;
    // 无外部闭包依赖的命名 loader（如 context、getVideos 等）跨同服务子路由共享 SWR 缓存，避免列表→详情瞬闪骨架屏
    if (deps.length === 0 && loader.name) {
      return `${currentAuthKey()}::fn:${loader.name}::${loader.toString()}`;
    }
    return `${currentAuthKey()}::${loc}::${loader.toString()}::${JSON.stringify(deps)}`;
  } catch {
    return null;
  }
}

function readLoadCache<T>(key: string | null): T | undefined {
  if (!key || !loadCache.has(key)) return undefined;
  return loadCache.get(key) as T;
}

function writeLoadCache(key: string | null, value: unknown) {
  if (!key) return;
  if (loadCache.size >= LOAD_CACHE_MAX) {
    const oldest = loadCache.keys().next().value;
    if (oldest) loadCache.delete(oldest);
  }
  loadCache.delete(key);
  loadCache.set(key, value);
}

/**
 * 拉数据的小钩子（带内存 SWR 秒开缓存）：返回 [data, reload, error]。
 * 再次进入已访问页面时直接用上次缓存 0ms 渲染（不闪骨架屏），同时后台静默刷新最新数据。
 */
export function useLoad<T>(
  loader: () => Promise<T>,
  deps: unknown[] = [],
  live = false,
): [T | undefined, () => void, string] {
  const cacheKey = buildLoadKey(loader, deps);
  const [data, setData] = useState<T | undefined>(() => readLoadCache<T>(cacheKey));
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 由调用方传入 deps 决定何时重新加载
  useEffect(() => {
    let alive = true;
    const cached = readLoadCache<T>(cacheKey);
    if (cached !== undefined) setData(cached);
    setError('');
    let timer: number | undefined;
    let running = false;
    async function refresh() {
      if (!alive || running) return;
      window.clearTimeout(timer);
      running = true;
      try {
        const next = await loader();
        if (alive) {
          writeLoadCache(cacheKey, next);
          setData(next);
          setError('');
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        running = false;
        if (alive && live && !document.hidden) timer = window.setTimeout(refresh, 3000);
      }
    }
    function visibility() {
      if (document.hidden) window.clearTimeout(timer);
      else void refresh();
    }
    void refresh();
    if (live) document.addEventListener('visibilitychange', visibility);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [...deps, tick, live]);
  return [data, useCallback(() => setTick((t) => t + 1), []), error];
}
