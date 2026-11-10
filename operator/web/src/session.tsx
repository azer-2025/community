import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Me, Meta } from './api/types';

interface Session {
  me: Me;
  meta: Meta;
  reloadMeta: () => Promise<void>;
  logout: () => void;
}

const Ctx = createContext<Session | null>(null);
export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession 要在登录后使用');
  return s;
}
export const useMeta = () => useSession().meta;

/** 登录状态：有令牌就拿账号和口径数据；令牌过期（401）回登录页。 */
export function SessionGate({ login, children }: { login: (done: () => void) => ReactNode; children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!tokenStore.get()) {
      setChecked(true);
      return;
    }
    try {
      const [m, mt] = await Promise.all([api<Me>('/api/auth/me'), api<Meta>('/api/meta')]);
      setMe(m);
      setMeta(mt);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    load();
    return onUnauthorized(() => {
      setMe(null);
      setMeta(null);
    });
  }, [load]);

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
    setMeta(null);
  }, []);

  const reloadMeta = useCallback(async () => {
    setMeta(await api<Meta>('/api/meta'));
  }, []);

  if (!checked) return null;
  if (!me || !meta) {
    if (error && tokenStore.get())
      return (
        <div className="empty" style={{ minHeight: '100vh', justifyContent: 'center' }}>
          <span className="danger-text">{error}</span>
          <button className="btn" onClick={load}>
            重试
          </button>
        </div>
      );
    return <>{login(load)}</>;
  }
  return <Ctx.Provider value={{ me, meta, reloadMeta, logout }}>{children}</Ctx.Provider>;
}
