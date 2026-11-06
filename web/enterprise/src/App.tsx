import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Me } from './api/enterprise';
import { Loading, ToastHost } from './components';
import { type Session, SessionCtx } from './session';
import Login from './shell/Login';
import Shell from './shell/Shell';
import './shell/shell.css';

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
  }, []);

  useEffect(() => onUnauthorized(logout), [logout]);

  const refresh = useCallback(() => {
    api<Me>('/api/enterprise/me').then(setMe, () => tokenStore.clear());
  }, []);

  useEffect(() => {
    if (!me && tokenStore.get()) {
      api<Me>('/api/enterprise/me')
        .then(setMe)
        .catch(() => tokenStore.clear())
        .finally(() => setBooting(false));
    }
  }, [me]);

  const session = useMemo<Session | null>(() => (me ? { me, logout, refresh } : null), [me, logout, refresh]);

  if (booting)
    return (
      <div className="boot">
        <Loading />
      </div>
    );
  return (
    <ToastHost>
      {session ? (
        <SessionCtx.Provider value={session}>
          <Shell />
        </SessionCtx.Provider>
      ) : (
        <Login
          onLogin={(next, token) => {
            tokenStore.set(token);
            setMe(next);
          }}
        />
      )}
    </ToastHost>
  );
}
