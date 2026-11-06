import { ArrowLeft, Building2, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type Choice, login, type Me, sendCode } from '../api/enterprise';
import { isMobile } from '../components';
import './login.css';

/** 手机号 + 验证码登录（A2-39）；手机号在几家企业里时，验证码对了再选企业。 */
export default function Login({ onLogin }: { onLogin: (me: Me, token: string) => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  const [devCode, setDevCode] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [choices, setChoices] = useState<Choice[] | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const getCode = async () => {
    if (!isMobile(phone)) return setError('手机号要 11 位，1 开头');
    setSending(true);
    setError('');
    try {
      const r = await sendCode(phone);
      setWait(r.resend_seconds);
      setDevCode(r.dev_code ?? '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const submit = async (enterpriseId?: number) => {
    setBusy(true);
    setError('');
    try {
      const r = await login(phone, code.trim(), enterpriseId);
      if ('token' in r) onLogin(r.me, r.token);
      else setChoices(r.choose);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (choices)
    return (
      <div className="login">
        <div className="login-card e-login">
          <Mark />
          <h1>选择企业</h1>
          <p className="muted">这个手机号在 {choices.length} 家企业里，选一家进入</p>
          <div className="e-orgs">
            {choices.map((c) => (
              <button
                key={c.enterprise_id}
                className="e-org-btn"
                disabled={busy}
                onClick={() => submit(c.enterprise_id)}
              >
                <Building2 size={18} />
                <span>
                  <b>{c.enterprise}</b>
                  <small>{c.role_name}</small>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
          {error && <div className="form-error">{error}</div>}
          <button
            type="button"
            className="btn block login-back"
            onClick={() => {
              setChoices(null);
              setError('');
            }}
          >
            <ArrowLeft size={15} />
            换个手机号
          </button>
        </div>
      </div>
    );

  return (
    <div className="login">
      <form
        className="login-card e-login"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Mark />
        <h1>汉阳澍企业服务</h1>
        <p className="muted">企业知识库 · 办公助手 · 政策申报</p>
        <input
          className="input"
          placeholder="手机号"
          inputMode="numeric"
          autoComplete="tel"
          maxLength={11}
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />
        <div className="e-code">
          <input
            className="input"
            placeholder="验证码"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <button type="button" className="btn" disabled={sending || wait > 0 || !phone} onClick={getCode}>
            {wait > 0 ? `${wait} 秒后重新获取` : sending ? '获取中…' : '获取验证码'}
          </button>
        </div>
        {devCode && (
          <div className="e-dev">
            <span>开发模式不发短信，验证码</span>
            <b className="mono">{devCode}</b>
            <button type="button" className="chip" onClick={() => setCode(devCode)}>
              填入
            </button>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy || !isMobile(phone) || code.length < 6}>
          {busy ? '登录中…' : '登录'}
        </button>
        <small className="e-note">企业由写字楼运营方开通，成员由企业管理员添加；没开通的手机号登录不了。</small>
      </form>
    </div>
  );
}

const Mark = () => (
  <span className="e-mark" aria-hidden>
    <svg viewBox="0 0 32 32">
      <path d="M8 25V9l9-3v19M17 12h7v13M5 25h22" />
      <path d="M11 12h2M11 16h2M11 20h2M20 16h1M20 20h1" />
    </svg>
  </span>
);
