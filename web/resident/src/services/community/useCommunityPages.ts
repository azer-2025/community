import { useEffect, useState } from 'react';

const size = 10;
export function useCommunityPages<T extends { id: number }>(
  load: (cursor: number | undefined, limit: number) => Promise<T[]>,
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
    async function fetchPage() {
      if (!active || loading) return;
      loading = true;
      setPending(true);
      setError('');
      try {
        const page = await load(cursor, size + 1);
        if (!active) return;
        const visible = page.slice(0, size);
        setRows((old) => [...(old ?? []), ...visible]);
        cursor = visible[visible.length - 1]?.id;
        setMore(page.length > size);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      } finally {
        loading = false;
        if (active) setPending(false);
      }
    }
    setRows(undefined);
    setMore(false);
    setNext(() => fetchPage);
    void fetchPage();
    return () => {
      active = false;
    };
  }, [load]);

  return { rows, more, next, pending, error, setRows };
}
