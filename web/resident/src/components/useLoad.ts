import { useCallback, useEffect, useState } from 'react';

/** 拉数据的小钩子：返回 [data, reload, error]。失败时 error 是给居民看的一句话，页面要显示出来（ErrorState）。 */
export function useLoad<T>(
  loader: () => Promise<T>,
  deps: unknown[] = [],
  live = false,
): [T | undefined, () => void, string] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 由调用方传入 deps 决定何时重新加载
  useEffect(() => {
    let alive = true;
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
