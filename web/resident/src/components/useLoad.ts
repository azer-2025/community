import { useCallback, useEffect, useState } from 'react';

/** 拉数据的小钩子：返回 [data, reload, error]。失败时 error 是给居民看的一句话，页面要显示出来（ErrorState）。 */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []): [T | undefined, () => void, string] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 由调用方传入 deps 决定何时重新加载
  useEffect(() => {
    let alive = true;
    setError('');
    loader().then(
      (d) => alive && setData(d),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [...deps, tick]);
  return [data, useCallback(() => setTick((t) => t + 1), []), error];
}
