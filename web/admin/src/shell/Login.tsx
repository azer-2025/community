import { useEffect, useState } from 'react';
import type { Me } from '../api/auth';
import { api } from '../api/client';
import './login.css';

const DEMO = [
  ['admin', '平台管理员'],
  ['guanjia', '物业管家'],
  ['zhuguan', '维修主管'],
  ['zhiban', '值班员'],
  ['kefu', '物业客服'],
];

export default function Login({ onLogin }: { onLogin: (me: Me, token: string) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dev, setDev] = useState(false);

  useEffect(() => {
    // 只在开发模式下展示演示账号
    api<{ dev_mode: boolean }>('/api/health').then(
      (h) => setDev(h.dev_mode),
      () => setDev(false),
    );
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ token: string; user: Me }>('/api/auth/login', {
        method: 'POST',
        json: { username, password },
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
        <span className="brand-mark lg" aria-hidden>
          <svg viewBox="0 0 32 32">
            <path d="M9 21V12l7-5 7 5v9" />
            <rect x="13.5" y="15" width="5" height="6" rx="1" />
          </svg>
        </span>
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
