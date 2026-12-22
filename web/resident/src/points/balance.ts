import { useEffect, useState } from 'react';
import { api, useResidentToken } from '../api/client';
export function useBalance() {
  const token = useResidentToken();
  const [value, set] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (token)
        api<{ balance: number }>('/api/resident/points').then(
          (x) => {
            if (alive) set(x.balance);
          },
          () => {
            if (alive) set(null);
          },
        );
    };
    set(null);
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('points-change', refresh);
    return () => {
      alive = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('points-change', refresh);
    };
  }, [token]);
  return value;
}
