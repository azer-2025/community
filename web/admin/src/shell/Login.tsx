import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type LoginResult, type Me, passwordProblem, usePasswordRule } from '../api/auth';
import { api } from '../api/client';
import './login.css';

const DEMO = [
  ['admin', '平台管理员'],
  ['guanjia', '物业管家'],
  ['zhuguan', '维修主管'],
  ['zhiban', '值班员'],
  ['kefu', '物业客服'],
  ['wangge', '网格员'],
];

const Brand = () => (
  <span className="brand-mark lg" aria-hidden>
    <svg viewBox="0 0 32 32">
      <path d="M9 21V12l7-5 7 5v9" />
      <rect x="13.5" y="15" width="5" height="6" rx="1" />
    </svg>
  </span>
);

export default function Login({ onLogin }: { onLogin: (me: Me, token: string) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dev, setDev] = useState(false);
  // 管理员新建或重置过密码的账号：账号密码对了，先设新密码才能进（B2-09）
  const [mustChange, setMustChange] = useState(false);

  useEffect(() => {
    // 只在开发模式下展示演示账号
    api<{ demo_data: boolean }>('/api/health').then(
      (h) => setDev(h.demo_data),
      () => setDev(false),
    );
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<LoginResult>('/api/auth/login', { method: 'POST', json: { username, password } });
      if ('token' in res) onLogin(res.user, res.token);
      else setMustChange(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (mustChange)
    return (
      <FirstPassword
        username={username}
        oldPassword={password}
        onBack={() => {
          setMustChange(false);
          setPassword('');
        }}
        onLogin={onLogin}
      />
    );

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Brand />
        <h1>汉阳澍社区</h1>
        <p className="muted">物业管理后台</p>
        <input
          className="input"
          placeholder="账号"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoFocus
        />
        <input
          className="input"
          placeholder="密码"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy || !username || !password}>
          {busy ? '登录中…' : '登录'}
        </button>
        {dev && (
          <div className="demo-accounts">
            <span>演示账号（密码 Hys@2026）</span>
            <div>
              {DEMO.map(([u, label]) => (
                <button
                  type="button"
                  key={u}
                  className="chip"
                  onClick={() => {
                    setUsername(u);
                    setPassword('Hys@2026');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

/** 首次登录（或被管理员重置密码后）设新密码，设好了直接进后台 */
function FirstPassword({
  username,
  oldPassword,
  onBack,
  onLogin,
}: {
  username: string;
  oldPassword: string;
  onBack: () => void;
  onLogin: (me: Me, token: string) => void;
}) {
  const rule = usePasswordRule();
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem =
      passwordProblem(next, rule, '新密码') ??
      (next === oldPassword ? '新密码不能和管理员给的密码相同' : next !== again ? '两次输入的新密码不一样' : null);
    setError(problem ?? '');
    if (problem) return;
    setBusy(true);
    try {
      const res = await api<{ token: string; user: Me }>('/api/auth/first-password', {
        method: 'POST',
        json: { username, old_password: oldPassword, new_password: next },
      });
      onLogin(res.user, res.token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Brand />
        <h1>设置新密码</h1>
        <p className="muted">
          账号 <span className="mono">{username}</span> 正在使用管理员设置的密码，换成只有你知道的新密码后才能进入后台。
        </p>
        <input
          className="input"
          placeholder="新密码"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoFocus
        />
        <input
          className="input"
          placeholder="再输一次新密码"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        {error ? (
          <div className="form-error">{error}</div>
        ) : (
          rule && <div className="login-hint">密码要求：{rule.text}</div>
        )}
        <button className="btn primary block" disabled={busy || !next || !again}>
          {busy ? '提交中…' : '确认并进入后台'}
        </button>
        <button type="button" className="btn block login-back" onClick={onBack}>
          <ArrowLeft size={15} />
          返回登录
        </button>
      </form>
    </div>
  );
}
