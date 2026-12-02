import { useEffect, useState } from 'react';
import { ApiError, clearSensitiveCache } from '../../api/client';

export function useCareLoad<T>(load: (signal: AbortSignal) => Promise<T>, interval = 0, clearOnRefresh = false) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the explicit reload trigger.
  useEffect(() => {
    let controller: AbortController | undefined;
    let timeout: number | undefined;
    function revalidate() {
      if (controller) return;
      const active = new AbortController();
      controller = active;
      if (clearOnRefresh) {
        setData(undefined);
        setError('');
        setErrorObj(null);
      }
      timeout = window.setTimeout(() => {
        active.abort();
        setData(undefined);
        const err = new ApiError(0, '网络连接超时，请稍后重试', 'network');
        setError(err.message);
        setErrorObj(err);
      }, 20_000);
      void load(active.signal)
        .then(
          (result) => {
            if (active.signal.aborted) return;
            setData(result);
            setError('');
            setErrorObj(null);
          },
          (reason: unknown) => {
            if (active.signal.aborted) return;
            setData(undefined);
            if (
              reason instanceof ApiError &&
              (reason.status === 401 || reason.status === 403 || reason.status === 404) &&
              reason.code !== 'pilot_not_open'
            ) {
              clearSensitiveCache(false);
            }
            setErrorObj(reason);
            setError(reason instanceof Error ? reason.message : '请求没有成功，请重试');
          },
        )
        .finally(() => {
          window.clearTimeout(timeout);
          controller = undefined;
        });
    }
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') revalidate();
    };
    revalidate();
    const timer = interval ? window.setInterval(refreshVisible, interval) : undefined;
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('pageshow', refreshVisible);
    return () => {
      controller?.abort();
      window.clearTimeout(timeout);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('pageshow', refreshVisible);
    };
  }, [load, interval, revision, clearOnRefresh]);
  return { data, error, errorObj, reload, setData };
}
