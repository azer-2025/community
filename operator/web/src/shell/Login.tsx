import { type FormEvent, useState } from 'react';
import { api, tokenStore } from '../api/client';
import BrandMark from './BrandMark';

/** 演示账号（密码都是 Hys@2026）：点一下填进表单 */
const DEMO: [string, string][] = [
  ['admin', '管理员'],
  ['liyun', '运营'],
  ['sunce', '测试'],
];

/** 登录页：和物业管理后台同款的居中卡片 */
export default function Login({ done }: { done: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ token: string }>('/api/auth/login', { method: 'POST', json: { username, password } });
      tokenStore.set(r.token);
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <BrandMark lg />
        <h1>汉阳澍社区</h1>
        <p className="muted">运营管理后台</p>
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
          type="password"
          placeholder="密码"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy || !username || !password}>
          {busy ? '登录中…' : '登录'}
        </button>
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
          <span>测试账号只能查看和调试，不能改配置、发布</span>
        </div>
      </form>
    </div>
  );
}
