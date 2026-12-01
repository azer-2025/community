import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, tokenStore } from '../../../api/client';
import { Button, Emoji, NavBar } from '../../../components';
import { loginResident } from '../api';
import { BIND_PATH, familyQuery, loginDestination } from '../flow';
import { CodeField, LOGIN_SENT_KEY } from './CodeField';

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const query = familyQuery(params.get('invite'));
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const canEnterDemo = !query && !tokenStore.get() && loginDestination(params) === '/demo/';

  useEffect(() => {
    if (!canEnterDemo) return;
    const controller = new AbortController();
    void api<{ dev_mode: boolean }>('/api/health', { signal: controller.signal, cache: 'no-store' })
      .then(({ dev_mode }) => setDemoAvailable(dev_mode))
      .catch(() => {});
    return () => controller.abort();
  }, [canEnterDemo]);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = await loginResident(phone, code);
      tokenStore.set(result.token);
      sessionStorage.removeItem(LOGIN_SENT_KEY);
      navigate(loginDestination(params), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_bound') {
        navigate(`${BIND_PATH}${query}`, { state: { phone } });
      } else {
        setCode('');
        setError(err instanceof ApiError ? err.message : '登录失败，请稍后再试');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="r-page bd-page">
      <NavBar title="居民登录" />
      <form
        className="r-scroll bd-scroll"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <header className="bd-hero">
          <Emoji e="🏠" size={28} tile={52} color="#3370ff" />
          <h2>欢迎回家</h2>
          <p>{query ? '用受邀手机号登录，再确认邀请。' : '用已绑定的手机号登录。'}</p>
        </header>
        <div className="bd-card bd-form">
          <CodeField
            login
            phone={phone}
            code={code}
            onPhone={(value) => {
              setPhone(value);
              setError('');
            }}
            onCode={setCode}
            error={error}
          />
        </div>
        <div className="bd-account-actions">
          <Button type="submit" block loading={busy} disabled={!/^1\d{10}$/.test(phone) || code.length !== 6}>
            登录
          </Button>
          <Link className="bd-account-link" to={`${BIND_PATH}${query}`}>
            首次使用，核验住户身份
          </Link>
          {canEnterDemo && demoAvailable && (
            <a className="bd-account-link" href="/api/dev/demo-login">
              进入演示
            </a>
          )}
        </div>
      </form>
    </div>
  );
}
