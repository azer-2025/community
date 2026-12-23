import { QrCode, RefreshCw, ShieldCheck, Smartphone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components';
import { getPayment, mockPay, type Payment, wechatH5Pay, wechatNativePay, yuan } from './api';
import './pay.css';

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * 苹果风统一收银台：
 * - mock 渠道（本地开发）：点确认走模拟回调
 * - wechat 渠道（正式微信支付 v3）：手机端优先 H5 拉起微信（未开通自动降级为 Native 扫码），桌面端直接展示微信扫码二维码，并自动轮询同步支付状态。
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
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [waitingWechat, setWaitingWechat] = useState(false);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  // 等待微信支付完成时，每 2 秒主动轮询一次订单状态
  useEffect(() => {
    if (!waitingWechat) return;
    let alive = true;
    const check = async () => {
      try {
        const latest = await getPayment(payment.no);
        if (!alive) return;
        if (latest.status === 'paid') {
          setWaitingWechat(false);
          onPaid(latest);
        } else if (latest.status === 'closed') {
          setWaitingWechat(false);
          setError('支付单已超时关闭，请重新发起支付');
        }
      } catch {
        // 忽略偶发网络抖动，继续下一次轮询
      }
    };
    pollRef.current = window.setInterval(check, 2200);
    return () => {
      alive = false;
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
  }, [waitingWechat, payment.no, onPaid]);

  const startNativeQr = async () => {
    const path = payment.prepay?.native_url;
    if (!path) {
      setError('微信扫码支付暂不可用');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await wechatNativePay(path);
      setQrSvg(res.qr_svg || '');
      setWaitingWechat(true);
    } catch (e) {
      setError((e as Error).message || '生成微信付款码失败');
    } finally {
      setBusy(false);
    }
  };

  const startH5 = async () => {
    const h5Path = payment.prepay?.h5_url;
    if (!h5Path) {
      await startNativeQr();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await wechatH5Pay(h5Path);
      setWaitingWechat(true);
      const sep = res.h5_url.includes('?') ? '&' : '?';
      const redirect = encodeURIComponent(window.location.href);
      window.location.href = `${res.h5_url}${sep}redirect_url=${redirect}`;
    } catch {
      // 若商户号暂未开通 H5 支付权限，自动降级为 Native 微信扫码，保证支付不中断
      setBusy(false);
      await startNativeQr();
    }
  };

  const checkNow = async () => {
    setChecking(true);
    setError('');
    try {
      const latest = await getPayment(payment.no);
      if (latest.status === 'paid') {
        setWaitingWechat(false);
        onPaid(latest);
      } else {
        setError('暂未收到微信付款成功通知，如已扣款请稍等 2 秒再点刷新');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const pay = async () => {
    if (payment.channel === 'wechat') {
      if (isMobileBrowser()) {
        await startH5();
      } else {
        await startNativeQr();
      }
      return;
    }
    const path = payment.prepay?.mock_pay;
    if (!path) {
      setError(`「${payment.channel_name}」还没接通，请稍后再试`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      onPaid(await mockPay(path));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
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

        {qrSvg && (
          <div className="pay-qr-box">
            <img src={qrSvg} alt="微信支付二维码" className="pay-qr-img" />
            <p className="pay-qr-tip">请使用微信「扫一扫」完成付款</p>
          </div>
        )}

        {error && (
          <p className="pay-err" role="alert">
            {error}
          </p>
        )}

        {waitingWechat ? (
          <div className="pay-wait-actions">
            <Button block loading={checking} onClick={checkNow}>
              <RefreshCw size={16} />
              我已完成支付，刷新状态
            </Button>
            {!qrSvg && (
              <button type="button" className="pay-alt-link" onClick={startNativeQr} disabled={busy}>
                <QrCode size={15} />
                改用微信扫码支付
              </button>
            )}
          </div>
        ) : (
          <div className="pay-wait-actions">
            <Button block loading={busy} onClick={pay}>
              {busy
                ? '正在拉起微信支付…'
                : payment.channel === 'wechat'
                  ? `微信支付 ¥${yuan(payment.amount_fen)}`
                  : `确认支付 ¥${yuan(payment.amount_fen)}`}
            </Button>
            {payment.channel === 'wechat' && isMobileBrowser() && (
              <button type="button" className="pay-alt-link" onClick={startNativeQr} disabled={busy}>
                <Smartphone size={15} />
                或生成付款二维码（微信扫一扫）
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
