import { ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components';
import { mockPay, type Payment, refreshWechatPayment, wechatAppPrepay, yuan } from './api';
import { hasWechatPay, launchWechatPay } from './nativeWechat';
import './pay.css';

/**
 * 收银台（A2-45）：从底部弹出，显示付什么、多少钱，点确认付钱。
 * 微信从 App 原生 SDK 打开，已付状态始终由中台确认。
 */
export function PaySheet({
  payment,
  onPaid,
  onClose,
}: {
  payment: Payment;
  onPaid: (p: Payment) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(false);
  const [checkingWechat, setCheckingWechat] = useState(false);
  const busyRef = useRef(false);
  const hasLeftApp = useRef(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const checkWechat = useCallback(() => {
    void run(async () => {
      const status = await refreshWechatPayment(payment.no);
      if (status.status === 'paid') {
        onPaid(status);
      } else {
        if (status.status === 'unpaid') setCheckingWechat(false);
        setError(
          status.status === 'review'
            ? '付款正在核对，请勿重复下单'
            : status.status === 'unpaid'
              ? '还未确认到账，可稍后再查'
              : '支付单已结束，请返回查看订单',
        );
      }
    });
  }, [onPaid, payment.no, run]);

  useEffect(() => {
    if (!checkingWechat) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hasLeftApp.current = true;
      if (document.visibilityState === 'visible' && hasLeftApp.current) {
        hasLeftApp.current = false;
        checkWechat();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [checkingWechat, checkWechat]);

  const pay = () => {
    void run(async () => {
      if (payment.channel === 'wechat') {
        if (!hasWechatPay()) throw new Error('请在居民 App 中使用微信支付');
        const params = await wechatAppPrepay(payment.no);
        hasLeftApp.current = false;
        setCheckingWechat(true);
        try {
          await launchWechatPay(params);
        } catch (e) {
          setCheckingWechat(false);
          throw e;
        }
      } else if (payment.prepay?.mock_pay) {
        onPaid(await mockPay(payment.prepay.mock_pay));
      } else {
        throw new Error(`「${payment.channel_name}」还没接通，请稍后再试`);
      }
    });
  };

  return (
    <div className={`pay-mask${shown ? ' on' : ''}`}>
      <button
        type="button"
        className="pay-backdrop"
        tabIndex={-1}
        aria-label="关闭"
        onClick={busy ? undefined : onClose}
      />
      <div className="pay-sheet" role="dialog" aria-modal="true" aria-label="确认付款">
        <button className="pay-x" onClick={onClose} disabled={busy} aria-label="不付了">
          <X size={20} />
        </button>
        <p className="pay-subject">{payment.subject}</p>
        <p className="pay-amount">
          <small>¥</small>
          {yuan(payment.amount_fen)}
        </p>
        <div className="pay-channel">
          <ShieldCheck size={18} />
          <span>{payment.channel_name}</span>
          {payment.channel === 'mock' && <em>测试环境，不会真扣钱</em>}
        </div>
        {error && (
          <p className="pay-err" role="alert">
            {error}
          </p>
        )}
        <Button block loading={busy} onClick={checkingWechat ? checkWechat : pay}>
          {busy ? '处理中' : checkingWechat ? '查看支付结果' : `确认支付 ¥${yuan(payment.amount_fen)}`}
        </Button>
      </div>
    </div>
  );
}
