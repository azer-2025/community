import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api/client';
import type { Application, Me } from '../api/merchant';
import { ApplicationForm, applicationReady, EMPTY } from './ApplicationForm';
import { PhoneCode } from './PhoneCode';
import './login.css';

type LoginResult = { token: string; me: Me };

const Brand = () => (
  <span className="brand-mark lg" aria-hidden>
    <svg viewBox="0 0 32 32">
      <path d="M8 13h16l-1.5-5h-13z" />
      <path d="M9 13v10h14V13" />
      <rect x="13.5" y="17" width="5" height="6" rx="1" />
    </svg>
  </span>
);

/** 登录（手机号 + 验证码，D-201）；还没入驻的点「申请入驻」。 */
export default function Login({ onLogin }: { onLogin: (me: Me, token: string) => void }) {
  const [applying, setApplying] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (applying) return <Apply onBack={() => setApplying(false)} onLogin={onLogin} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<LoginResult>('/api/merchant/auth/login', { method: 'POST', json: { phone, code } });
      onLogin(r.me, r.token);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Brand />
        <h1>汉阳澍社区</h1>
        <p className="muted">商户端后台 · 店长和店员登录</p>
        <PhoneCode purpose="login" phone={phone} code={code} onPhone={setPhone} onCode={setCode} onError={setError} />
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy || phone.length !== 11 || code.length !== 6}>
          {busy ? '登录中…' : '登录'}
        </button>
        <p className="login-alt">
          还没入驻？
          <button type="button" className="link" onClick={() => setApplying(true)}>
            申请入驻
          </button>
        </p>
        <p className="login-to-mobile">
          也可以在手机上使用 <a href="/m/">商户端</a>
        </p>
      </form>
    </div>
  );
}

/** 申请入驻：先填商户和门店资料，最后验证手机号；提交后这个手机号是店长，商户进入「待审核」。 */
function Apply({ onBack, onLogin }: { onBack: () => void; onLogin: (me: Me, token: string) => void }) {
  const [form, setForm] = useState<Application>(EMPTY);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<LoginResult>('/api/merchant/auth/apply', {
        method: 'POST',
        json: { ...form, phone, code },
      });
      onLogin(r.me, r.token);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="login apply">
      <div className="login-card wide">
        <button type="button" className="back" onClick={onBack}>
          <ArrowLeft size={16} />
          返回登录
        </button>
        <h1>申请入驻</h1>
        <p className="muted">汉阳澍社区周边的商户都可以申请。物业审核通过后，就能用经营日报、营销内容这些功能。</p>
        <ApplicationForm value={form} onChange={setForm}>
          <h3 className="form-sec">验证手机号</h3>
          <p className="form-note">这个手机号就是店长的登录账号。营业执照照片在提交后上传。</p>
          <PhoneCode purpose="apply" phone={phone} code={code} onPhone={setPhone} onCode={setCode} onError={setError} />
        </ApplicationForm>
        {error && <div className="form-error">{error}</div>}
        <button
          className="btn primary block"
          onClick={submit}
          disabled={busy || !applicationReady(form) || phone.length !== 11 || code.length !== 6}
        >
          {busy ? '提交中…' : '提交申请'}
        </button>
      </div>
    </div>
  );
}
