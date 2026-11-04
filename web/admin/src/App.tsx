import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Me, Role } from './api/auth';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Meta } from './api/meta';
import { Loading, ToastHost } from './components';
import { type Session, SessionCtx } from './session';
import Login from './shell/Login';
import Shell from './shell/Shell';

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
  }, []);

  useEffect(() => onUnauthorized(logout), [logout]);

  useEffect(() => {
    if (!me && tokenStore.get()) {
      api<Me>('/api/auth/me')
        .then(setMe)
        .catch(() => tokenStore.clear())
        .finally(() => setBooting(false));
    }
  }, [me]);

  useEffect(() => {
    if (me) api<Meta>('/api/meta').then(setMeta);
  }, [me]);

  const session = useMemo<Session | null>(
    () =>
      me && meta
        ? { me, meta, logout, can: (...roles: Role[]) => me.role === 'admin' || roles.includes(me.role) }
        : null,
    [me, meta, logout],
  );

  if (booting || (me && !meta))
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
          onLogin={(user, token) => {
            tokenStore.set(token);
            setMe(user);
          }}
        />
      )}
    </ToastHost>
  );
}
