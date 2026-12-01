import { useEffect, useState } from 'react';

export function useCareLoad<T>(load: (signal: AbortSignal) => Promise<T>, interval = 0, clearOnRefresh = false) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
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
      }
      timeout = window.setTimeout(() => {
        active.abort();
        setData(undefined);
        setError('网络连接超时，请稍后重试');
      }, 20_000);
      void load(active.signal)
        .then(
          (result) => {
            if (active.signal.aborted) return;
            setData(result);
            setError('');
          },
          (reason: Error) => {
            if (active.signal.aborted) return;
            setData(undefined);
            setError(reason.message);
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
  return { data, error, reload, setData };
}
