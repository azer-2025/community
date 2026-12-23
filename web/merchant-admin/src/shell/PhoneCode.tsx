import { useEffect, useState } from 'react';
import { api } from '../api/client';

/**
 * 手机号 + 验证码两个输入框（D-114）。开发模式下不发短信，接口把验证码返回来，这里直接显示。
 * 获取后 60 秒内按钮倒计时，不能重复获取。
 */
export function PhoneCode({
  purpose,
  phone,
  code,
  onPhone,
  onCode,
  onError,
}: {
  purpose: 'login' | 'apply';
  phone: string;
  code: string;
  onPhone: (v: string) => void;
  onCode: (v: string) => void;
  onError: (msg: string) => void;
}) {
  const [wait, setWait] = useState(0);
  const [dev, setDev] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async () => {
    setSending(true);
    onError('');
    try {
      const r = await api<{ resend_seconds: number; dev_code?: string }>('/api/merchant/auth/code', {
        method: 'POST',
        json: { phone, purpose },
      });
      setWait(r.resend_seconds);
      setDev(r.dev_code ?? '');
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const phoneOk = /^1\d{10}$/.test(phone);
  return (
    <>
      <input
        className="input"
        placeholder="手机号"
        inputMode="numeric"
        autoComplete="tel"
        maxLength={11}
        value={phone}
        onChange={(e) => onPhone(e.target.value.replace(/\D/g, ''))}
      />
      <div className="code-row">
        <input
          className="input"
          placeholder="6 位验证码"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/\D/g, ''))}
        />
        <button type="button" className="btn" disabled={!phoneOk || wait > 0 || sending} onClick={send}>
          {wait > 0 ? `${wait} 秒后重新获取` : sending ? '正在获取…' : '获取验证码'}
        </button>
      </div>
      {dev && <p className="dev-code">开发模式不发短信，验证码是 {dev}</p>}
    </>
  );
}
