import { useEffect, useState } from 'react';
import { ApiError, api } from './client';

/**
 * 服务菜单（会议结论第五节第 2 条）：商户端「经营」页显示哪些功能，由运营端「服务分发」按小区决定，商户自己不开关。
 * 中台 GET /api/merchant/menu（backend/app/routers/menu.py）现取运营端；on 是 false 的功能入口不显示。
 */
export interface MenuItem {
  key: string;
  on: boolean;
}

/** 停发的服务 key；没读出来时 error 有原因，入口先按默认全开显示 */
export function useMenuOff(): { off: ReadonlySet<string>; error: string } {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api<{ items: MenuItem[] }>('/api/merchant/menu').then(
      (r) => {
        if (!alive) return;
        setOff(new Set(r.items.filter((i) => !i.on).map((i) => i.key)));
        setError('');
      },
      (e: unknown) => alive && setError(e instanceof ApiError ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);
  return { off, error };
}
