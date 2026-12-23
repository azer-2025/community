import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api/client';
import type { Me } from './api/merchant';
import { Loading, Modal, Presence, ToastHost } from './components';
import { type Session, SessionCtx } from './session';
import Login from './shell/Login';
import Pending from './shell/Pending';
import Shell from './shell/Shell';

interface ReviewNotice {
  kind: 'approved' | 'rejected';
  name: string;
  reason: string;
}

const REVIEW_SEEN = 'hys-merchant-review-seen';
const REVIEW_PROMPT_DAYS = 7;

/** 同一次审核（状态 + 审核时间）只提示一次；换浏览器 / 清缓存后会再提示。 */
function reviewKey(me: Me): string {
  return `${REVIEW_SEEN}-${me.merchant.id}-${me.merchant.reviewed_at ?? ''}`;
}

function noticeOf(me: Me): ReviewNotice {
  return {
    kind: me.merchant.status === 'approved' ? 'approved' : 'rejected',
    name: me.merchant.name,
    reason: me.merchant.reject_reason,
  };
}

/** 最近 REVIEW_PROMPT_DAYS 天审过、还没提示过，就有审核结果要告诉商户。 */
function shouldPrompt(me: Me): boolean {
  const status = me.merchant.status;
  if (status !== 'approved' && status !== 'rejected') return false;
  if (!me.merchant.reviewed_at) return false;
  if (Date.now() - new Date(me.merchant.reviewed_at).getTime() > REVIEW_PROMPT_DAYS * 24 * 3600_000) return false;
  return !localStorage.getItem(reviewKey(me));
}

/**
 * 商户端后台入口：没登录进登录页；商户待审核、被驳回进审核状态页；
 * 通过审核后进外壳（左侧菜单，仿物业管理后台）。
 * 审核期间每 5 秒查一次账号状态，物业审完通过 / 驳回后马上弹提示。
 */
export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));
  const [reviewNotice, setReviewNotice] = useState<ReviewNotice | null>(null);
  const statusRef = useRef<Me['merchant']['status'] | null>(null);

  const logout = useCallback(() => {
    tokenStore.clear();
    setMe(null);
    setReviewNotice(null);
  }, []);
  useEffect(() => onUnauthorized(logout), [logout]);

  useEffect(() => {
    if (!me && tokenStore.get()) {
      api<Me>('/api/merchant/me')
        .then((next) => {
          setMe(next);
          if (shouldPrompt(next)) {
            localStorage.setItem(reviewKey(next), '1');
            setReviewNotice(noticeOf(next));
          }
        })
        .catch(() => tokenStore.clear())
        .finally(() => setBooting(false));
    }
  }, [me]);

  useEffect(() => {
    statusRef.current = me?.merchant.status ?? null;
  }, [me]);

  // 待审核、被驳回时轮询账号状态；物业审核完，下一次查询就会换 state（通过 / 驳回）。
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
            setReviewNotice(noticeOf(next));
          }
          setMe(next);
        })
        .catch(() => {
          // 网络抖动时下一轮再试；401 由 api() 触发 onUnauthorized 退出
        });
    }, 5000);
    return () => clearInterval(timer);
  }, [me]);

  const session = useMemo<Session | null>(
    () =>
      me
        ? {
            me,
            setMe,
            logout,
            can: (...roles) => roles.includes(me.user.role),
          }
        : null,
    [me, logout],
  );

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
            if (shouldPrompt(user)) {
              localStorage.setItem(reviewKey(user), '1');
              setReviewNotice(noticeOf(user));
            }
          }}
        />
      )}
      <Presence>
        {reviewNotice && (
          <Modal
            title={reviewNotice.kind === 'approved' ? '入驻审核已通过' : '入驻审核未通过'}
            onClose={() => setReviewNotice(null)}
            footer={
              <button className="btn primary" onClick={() => setReviewNotice(null)}>
                {reviewNotice.kind === 'approved' ? '进入后台' : '我知道了'}
              </button>
            }
          >
            {reviewNotice.kind === 'approved' ? (
              <>
                <p>
                  <b>{reviewNotice.name}</b> 的入驻申请已经通过物业审核，现在可以使用商户端后台了。
                </p>
                <p className="muted">左边的经营、订单、商品、营销等功能已经可以使用。</p>
              </>
            ) : (
              <>
                <p>
                  <b>{reviewNotice.name}</b> 的入驻申请没有通过物业审核。
                </p>
                <p className="red">驳回原因：{reviewNotice.reason || '物业没有填写原因，请联系物业'}</p>
                <p className="muted">修改资料后可以重新提交，审核通过后会再提示一次。</p>
              </>
            )}
          </Modal>
        )}
      </Presence>
    </ToastHost>
  );
}
