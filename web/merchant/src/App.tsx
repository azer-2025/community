import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Me } from './api/merchant';
import { Loading, ToastHost } from './components';
import { type Session, SessionCtx } from './session';
import Login from './shell/Login';
import Pending from './shell/Pending';
import Shell from './shell/Shell';

/** 商户端入口：没登录进登录页；商户待审核、被驳回进审核状态页；通过了进外壳（docs/rules/merchant.md「商户状态」）。 */
export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
  }, []);
  useEffect(() => onUnauthorized(logout), [logout]);

  useEffect(() => {
    if (!me && tokenStore.get()) {
      api<Me>('/api/merchant/me')
        .then(setMe)
        .catch(() => tokenStore.clear())
        .finally(() => setBooting(false));
    }
  }, [me]);

  const session = useMemo<Session | null>(() => (me ? { me, setMe, logout } : null), [me, logout]);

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
          {session.me.merchant.usable ? <Shell /> : <Pending />}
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
