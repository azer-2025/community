import { useEffect, useState } from 'react';

const size = 10;
export function useCommunityPages<T extends { id: number }>(
  load: (cursor: number | undefined, limit: number) => Promise<T[]>,
  live = false,
) {
  const [rows, setRows] = useState<T[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [next, setNext] = useState<() => void>(() => () => {});

  useEffect(() => {
    let active = true;
    let loading = false;
    let cursor: number | undefined;
    let count = size;
    async function fetchPage(refresh = false) {
      if (!active || loading) return;
      loading = true;
      if (!refresh) setPending(true);
      setError('');
      try {
        const take = refresh ? count : size;
        // 按服务端分页上限分批回读，保留用户已展开的页数。
        const page = await load(refresh ? undefined : cursor, Math.min(50, take + 1));
        while (active && page.length < take + 1 && page.length % 50 === 0 && page.length) {
          const batch = await load(page[page.length - 1].id, Math.min(50, take + 1 - page.length));
          page.push(...batch);
          if (batch.length < 50) break;
        }
        if (!active) return;
        const visible = page.slice(0, take);
        if (!refresh && cursor) count += size;
        setRows((old) => (refresh ? visible : [...(old ?? []), ...visible]));
        cursor = visible[visible.length - 1]?.id;
        setMore(page.length > take);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      } finally {
        loading = false;
        if (active) setPending(false);
      }
    }
    setRows(undefined);
    setMore(false);
    setNext(() => () => fetchPage());
    void fetchPage();
    function sync() {
      if (!document.hidden) void fetchPage(true);
    }
    const timer = live ? window.setInterval(sync, 3000) : undefined;
    if (live) document.addEventListener('visibilitychange', sync);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [load, live]);

  return { rows, more, next, pending, error, setRows };
}
