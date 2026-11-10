import { type FormEvent, useState } from 'react';
import { api, tokenStore } from '../api/client';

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
      <div className="login-art">
        <div className="logo">
          <span className="logo-mark" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" strokeWidth="2.4" strokeLinejoin="round">
              <path d="M5 19V10l7-5 7 5v9" />
              <path d="M10 19v-5h4v5" />
            </svg>
          </span>
          <div>
            <strong>汉阳澍运营平台</strong>
          </div>
        </div>
        <h1>
          社区智能体
          <br />
          自营运营后台
        </h1>
        <p>智能体资产、知识库、对话巡检、反馈闭环和数据复盘，在一个后台里管好。</p>
        <div className="login-points">
          <span>
            <b>8</b>类社区场景
          </span>
          <span>
            <b>5</b>个试点小区
          </span>
          <span>
            <b>1</b>键应急关停
          </span>
        </div>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <h2>登录</h2>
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
          {error && <span className="danger-text small">{error}</span>}
          <button className="btn primary" disabled={busy || !username || !password}>
            {busy ? '登录中…' : '登录'}
          </button>
          <p className="hint">
            演示账号（密码都是 Hys@2026）：admin 管理员、liyun 运营、sunce 测试。
            <br />
            测试账号只能查看和调试，不能改配置、发布。
          </p>
        </form>
      </div>
    </div>
  );
}
