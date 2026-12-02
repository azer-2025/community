import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { sendCode } from '../api';

const PHONE = /^1\d{10}$/;

/** 发过验证码的手机号、倒计时截止时间、测试环境的验证码：去结果页再回来时接着倒数，不用重新获取 */
export const BIND_SENT_KEY = 'hys-bind-sent';
export const LOGIN_SENT_KEY = 'hys-resident-login-sent';
interface Sent {
  phone: string;
  until: number;
  dev: string;
}
function loadSent(key: string): Sent | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** 还剩几秒：按截止时间算，切到后台再回来也准，不靠 setInterval 一秒一秒减 */
function useCountdown(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= now) return;
    const t = window.setTimeout(() => setNow(Date.now()), 250);
    return () => clearTimeout(t);
  }, [until, now]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * 手机号 + 验证码（A3-12）：手机号填对了才能点「获取验证码」，发出后按钮倒计时 60 秒（秒数以中台返回的为准），
 * 到点变成「重新获取」。中台说太频繁（429）时把它的提示显示在下面。测试环境中台直接给验证码，显示出来点一下就填好。
 */
export function CodeField({
  phone,
  onPhone,
  code,
  onCode,
  error,
  login = false,
  disabled = false,
}: {
  phone: string;
  onPhone: (v: string) => void;
  code: string;
  onCode: (v: string) => void;
  /** 提交时验证码不对的提示（由页面传进来） */
  error?: string;
  login?: boolean;
  disabled?: boolean;
}) {
  const codeId = useId();
  const key = login ? LOGIN_SENT_KEY : BIND_SENT_KEY;
  const [saved, setSaved] = useState(() => loadSent(key));
  const mine = saved?.phone === phone ? saved : null;
  const left = useCountdown(mine?.until ?? 0);
  const [sending, setSending] = useState(false);
  const [hint, setHint] = useState('');
  const [canRetrySend, setCanRetrySend] = useState(false);
  const devCode = mine?.dev ?? '';
  const codeRef = useRef<HTMLInputElement>(null);
  const phoneOk = PHONE.test(phone);

  const send = async () => {
    if (sending || disabled || !phoneOk || left > 0) return;
    setSending(true);
    setHint('');
    setCanRetrySend(false);
    try {
      const r = await sendCode(phone, login);
      const next = { phone, until: Date.now() + r.cooldown_seconds * 1000, dev: r.dev_code ?? '' };
      setSaved(next);
      sessionStorage.setItem(key, JSON.stringify(next));
      codeRef.current?.focus();
    } catch (e) {
      setCanRetrySend(e instanceof ApiError && (e.code === 'network' || e.status >= 500));
      setHint(e instanceof ApiError ? e.message : '验证码没发出去，请稍后再试');
    } finally {
      setSending(false);
    }
  };

  const label = sending ? '发送中…' : left > 0 ? `${left} 秒后重发` : mine ? '重新获取' : '获取验证码';
  const shown = error || hint;

  return (
    <>
      <label className="bd-row">
        <span className="bd-label">手机号</span>
        <input
          className="bd-input"
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          maxLength={11}
          disabled={disabled}
          placeholder="住户台账登记的手机号"
          value={phone}
          onChange={(e) => {
            setHint('');
            setCanRetrySend(false);
            onCode('');
            onPhone(e.target.value.replace(/\D/g, ''));
          }}
        />
      </label>
      <div className="bd-row bd-code-row">
        <label className="bd-label" htmlFor={codeId}>
          验证码
        </label>
        <input
          id={codeId}
          ref={codeRef}
          className="bd-input bd-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          disabled={disabled}
          placeholder="6 位数字"
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/\D/g, ''))}
        />
        <button
          type="button"
          className="bd-send"
          disabled={disabled || !phoneOk || sending || left > 0}
          onClick={() => void send()}
          aria-live="polite"
        >
          <span key={left > 0 ? 'wait' : label}>{label}</span>
        </button>
      </div>
      {shown && (
        <div className="bd-field-err-row" role="alert">
          <p className="bd-field-err">{shown}</p>
          {!error && canRetrySend && phoneOk && !sending && (
            <button type="button" className="bd-inline-retry" onClick={() => void send()}>
              重试发送
            </button>
          )}
        </div>
      )}
      {devCode && !shown && (
        <button type="button" className="bd-dev" disabled={disabled} onClick={() => onCode(devCode)}>
          测试环境不发短信，验证码 <b>{devCode}</b>，点这里填入
        </button>
      )}
    </>
  );
}
