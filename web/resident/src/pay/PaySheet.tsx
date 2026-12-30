import { ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../components';
import { inWechat } from '../shell/wechat';
import {
  checkoutWechat,
  mockPay,
  type Payment,
  refreshPayment,
  startWechatH5,
  startWechatOAuth,
  type WechatJsapiParams,
  type WechatOAuth,
  wechatAppPrepay,
  yuan,
} from './api';
import { hasWechatPay, launchWechatPay } from './nativeWechat';
import './pay.css';

declare global {
  interface Window {
    WeixinJSBridge?: {
      invoke(
        method: 'getBrandWCPayRequest',
        params: WechatJsapiParams,
        callback: (result: { err_msg?: string }) => void,
      ): void;
    };
  }
}

/** 收银台（A2-45）：显示金额，打开对应渠道并核对付款结果。 */
export function PaySheet({
  payment,
  oauth,
  startChecking,
  onPaid,
  onClose,
}: {
  payment: Payment;
  oauth?: WechatOAuth;
  /** 从微信 H5 收银台回来、还没确认到账时，打开即查询。 */
  startChecking?: boolean;
  onPaid: (p: Payment) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(false);
  const [authorization, setAuthorization] = useState(oauth);
  const [jsapi, setJsapi] = useState<WechatJsapiParams>();
  const [confirming, setConfirming] = useState(false);
  const [checkingNative, setCheckingNative] = useState(Boolean(startChecking));
  const [qrSvg, setQrSvg] = useState('');
  const leftApp = useRef(false);
  const autoChecked = useRef(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const reconcile = async (result?: string) => {
    setConfirming(true);
    const checked = await refreshPayment(payment.no);
    if (checked.status === 'paid') {
      onPaid(checked);
    } else if (checked.status !== 'unpaid') {
      onClose();
    } else if (result === 'get_brand_wcpay_request:cancel' || result === 'get_brand_wcpay_request:fail') {
      setConfirming(false);
      setError(result.endsWith(':cancel') ? '已取消付款，可以重新支付' : '微信收银台未完成付款，请重试');
    } else {
      setError('暂未确认到账，可以再次查询支付结果');
    }
  };

  const checkNative = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const checked = await refreshPayment(payment.no);
      if (checked.status === 'paid') {
        onPaid(checked);
      } else if (checked.status !== 'unpaid') {
        onClose();
      } else {
        setError('暂未确认到账，可稍后再次查询');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [onClose, onPaid, payment.no]);

  useEffect(() => {
    if (!qrSvg) return;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const checked = await refreshPayment(payment.no);
        if (!alive) return;
        if (checked.status === 'paid') onPaid(checked);
        else if (checked.status !== 'unpaid') onClose();
      } catch {
        // ignore transient poll error
      }
    }, 2200);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [qrSvg, onClose, onPaid, payment.no]);

  useEffect(() => {
    if (!startChecking || autoChecked.current) return;
    autoChecked.current = true;
    void checkNative();
  }, [checkNative, startChecking]);

  useEffect(() => {
    if (!checkingNative) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leftApp.current = true;
      if (document.visibilityState === 'visible' && leftApp.current) {
        leftApp.current = false;
        void checkNative();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [checkNative, checkingNative]);

  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      if (confirming) {
        await reconcile();
        return;
      }
      if (payment.channel === 'wechat') {
        if (hasWechatPay()) {
          const params = await wechatAppPrepay(payment.no);
          setCheckingNative(true);
          try {
            await launchWechatPay(params);
          } catch (e) {
            setCheckingNative(false);
            throw e;
          }
          return;
        }
        let params = jsapi;
        if (!params) {
          setAuthorization(undefined);
          const checkout = await checkoutWechat(payment.no, inWechat ? 'jsapi' : 'h5', authorization);
          if (checkout.kind === 'authorize') {
            startWechatOAuth(payment.no, checkout.state, checkout.url);
            return;
          }
          if (checkout.kind === 'h5') {
            startWechatH5(payment.no, checkout.url);
            return;
          }
          if (checkout.kind === 'native') {
            setQrSvg(checkout.qr_svg);
            setCheckingNative(true);
            return;
          }
          params = checkout.params;
          setJsapi(params);
        }
        const bridge = window.WeixinJSBridge;
        if (!bridge) throw new Error('微信收银台正在加载，请稍后再试');
        const result = await new Promise<string | undefined>((resolve) => {
          bridge.invoke('getBrandWCPayRequest', params, (reply) => resolve(reply.err_msg));
        });
        await reconcile(result);
      } else if (payment.prepay?.mock_pay) {
        onPaid(await mockPay(payment.prepay.mock_pay));
      } else {
        setError(`「${payment.channel_name}」还没接通，请稍后再试`);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const modal = (
    <div className={`pay-mask${shown ? ' on' : ''}`}>
      <button
        type="button"
        className="pay-backdrop"
        tabIndex={-1}
        aria-label="关闭"
        onClick={busy ? undefined : onClose}
      />
      <div className="pay-sheet" role="dialog" aria-modal="true" aria-label="确认付款">
        <span className="pay-grab" aria-hidden="true" />
        <button type="button" className="pay-x" onClick={onClose} disabled={busy} aria-label="不付了">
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
        {qrSvg && (
          <div className="pay-qr-box">
            <img src={qrSvg} alt="微信支付二维码" className="pay-qr-img" />
            <p className="pay-qr-tip">请用微信「扫一扫」完成付款</p>
          </div>
        )}
        {error && (
          <p className="pay-err" role="alert">
            {error}
          </p>
        )}
        <Button block loading={busy} onClick={checkingNative ? () => void checkNative() : pay}>
          {confirming || checkingNative ? '查询支付结果' : `确认支付 ¥${yuan(payment.amount_fen)}`}
        </Button>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}
