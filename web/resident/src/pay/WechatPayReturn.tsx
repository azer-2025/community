import { useEffect, useState } from 'react';
import { tokenStore } from '../api/client';
import { getPayment, type Payment, takeWechatReturn } from './api';
import { PaySheet } from './PaySheet';

type Resume = {
  payment: Payment;
  oauth?: { code: string; state: string };
  startChecking: boolean;
};

/**
 * 微信支付回到居民端后恢复收银台。
 *
 * 微信内 JSAPI 要先跳公众号授权，手机浏览器会跳 H5 收银台；这两个入口都会回到居民端。
 * 回到页面后如果支付单还没确认，就把原单的收银台重新打开：JSAPI 带上授权 code 继续付款，
 * H5 直接查询是否已经到账。已经在别处付好的单则刷新页面，避免页面停在旧余额。
 */
export function WechatPayReturn() {
  const [resume, setResume] = useState<Resume>();
  useEffect(() => {
    const back = takeWechatReturn();
    if (!back) return;
    const no = back.oauth?.no ?? back.no;
    if (!no || !tokenStore.get()) return;
    void getPayment(no)
      .then((payment) => {
        if (payment.status === 'unpaid') {
          setResume({
            payment,
            oauth: back.oauth ? { code: back.oauth.code, state: back.oauth.state } : undefined,
            startChecking: back.h5,
          });
        } else {
          window.location.reload();
        }
      })
      .catch(() => {
        // 换账号、单子已不存在等情况不回显旧支付单；页面本身照常加载。
      });
  }, []);

  if (!resume) return null;
  return (
    <PaySheet
      payment={resume.payment}
      oauth={resume.oauth}
      startChecking={resume.startChecking}
      onPaid={() => window.location.reload()}
      onClose={() => setResume(undefined)}
    />
  );
}
