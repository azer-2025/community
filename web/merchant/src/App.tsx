import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Me } from './api/merchant';
import { Loading, ToastHost, useToast } from './components';
import { type Session, SessionCtx } from './session';
import Login from './shell/Login';
import Pending from './shell/Pending';
import Shell from './shell/Shell';

const REVIEW_SEEN = 'hys-merchant-review-seen';
const REVIEW_PROMPT_DAYS = 7;

function reviewKey(me: Me): string {
  return `${REVIEW_SEEN}-${me.merchant.id}-${me.merchant.reviewed_at ?? ''}`;
}

function resultText(me: Me): string {
  return me.merchant.status === 'approved'
    ? `入驻审核已通过：${me.merchant.name}`
    : `入驻审核未通过：${me.merchant.reject_reason || '请联系物业'}`;
}

/**
 * 商户端注册账号后，物业在后台审核。这里在待审核 / 被驳回时每 5 秒查一次账号状态，
 * 审核结果一出来就给端内提示（通过、驳回都有），并让 App 自动切到对应页面。
 */
function ReviewPoller({ me, setMe }: { me: Me | null; setMe: (me: Me) => void }) {
  const toast = useToast();
  const statusRef = useRef<Me['merchant']['status'] | null>(null);

  useEffect(() => {
    statusRef.current = me?.merchant.status ?? null;
  }, [me]);

  // 最近 7 天的审核结果，登录后提示一次
  useEffect(() => {
    if (!me) return;
    const { status, reviewed_at } = me.merchant;
    if ((status !== 'approved' && status !== 'rejected') || !reviewed_at) return;
    if (Date.now() - new Date(reviewed_at).getTime() > REVIEW_PROMPT_DAYS * 24 * 3600_000) return;
    const key = reviewKey(me);
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    toast(resultText(me), status === 'approved' ? 'ok' : 'err');
  }, [me, toast]);

  useEffect(() => {
    if (!me || me.merchant.usable) return;
    const timer = setInterval(() => {
      api<Me>('/api/merchant/me')
        .then((next) => {
          const before = statusRef.current;
          if (
            before &&
            next.merchant.status !== before &&
            (next.merchant.status === 'approved' || next.merchant.status === 'rejected')
          ) {
            localStorage.setItem(reviewKey(next), '1');
            toast(resultText(next), next.merchant.status === 'approved' ? 'ok' : 'err');
          }
          setMe(next);
        })
        .catch(() => {
          // 网络抖动时下一轮再试；401 由 api() 触发 onUnauthorized 退出
        });
    }, 5000);
    return () => clearInterval(timer);
  }, [me, setMe, toast]);

  return null;
}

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
      <ReviewPoller me={me} setMe={setMe} />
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
