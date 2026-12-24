import { useEffect, useState } from 'react';
import { api, useResidentToken } from '../api/client';
export function useBalance() {
  const token = useResidentToken();
  const [value, set] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    let revision = 0;
    const refresh = () => {
      if (document.hidden) return;
      const request = ++revision;
      if (token)
        api<{ balance: number }>('/api/resident/points').then(
          (x) => {
            if (alive && request === revision) set(x.balance);
          },
          () => {
            if (alive && request === revision) set(null);
          },
        );
    };
    set(null);
    refresh();
    // 后台生成任务可在首页打开期间结算。
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('points-change', refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('points-change', refresh);
    };
  }, [token]);
  return value;
}
