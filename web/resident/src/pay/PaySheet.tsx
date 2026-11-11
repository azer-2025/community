import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../components';
import { mockPay, type Payment, yuan } from './api';
import './pay.css';

/**
 * 收银台（A2-45）：从底部弹出，显示付什么、多少钱，点确认付钱。
 * 一期只有模拟支付（测试环境）：点确认后中台模拟渠道回调，和真实支付走同一条记账路；微信支付接通后（A2-48）在这里调起 JSAPI。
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
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const pay = async () => {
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
        {error && (
          <p className="pay-err" role="alert">
            {error}
          </p>
        )}
        <Button block loading={busy} onClick={pay}>
          {busy ? '正在付款' : `确认支付 ¥${yuan(payment.amount_fen)}`}
        </Button>
      </div>
    </div>
  );
}
