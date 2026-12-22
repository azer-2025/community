import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, tokenStore } from '../../../api/client';
import { Button, Emoji, NavBar, Sk, Skeleton } from '../../../components';
import { loginResident } from '../api';
import { authQuery, BIND_PATH, familyQuery, loginDestination, safeNext } from '../flow';
import { CodeField, LOGIN_SENT_KEY } from './CodeField';

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const inviteOnly = familyQuery(params.get('invite'));
  const query = authQuery(params);
  const nextTarget = safeNext(params.get('next'));
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const [busy, setBusy] = useState(false);
  const [demoAvailable, setDemoAvailable] = useState<boolean | null>(null);
  const canEnterDemo = !inviteOnly && !tokenStore.get() && loginDestination(params) === '/demo/';

  useEffect(() => {
    if (!canEnterDemo) {
      setDemoAvailable(false);
      return;
    }
    const controller = new AbortController();
    void api<{ demo_data: boolean }>('/api/health', { signal: controller.signal, cache: 'no-store' })
      .then(({ demo_data }) => setDemoAvailable(demo_data))
      .catch(() => setDemoAvailable(false));
    return () => controller.abort();
  }, [canEnterDemo]);

  async function submit() {
    if (busy || !/^1\d{10}$/.test(phone) || code.length !== 6) return;
    setBusy(true);
    setError('');
    setCanRetry(false);
    try {
      const result = await loginResident(phone, code);
      tokenStore.set(result.token);
      sessionStorage.removeItem(LOGIN_SENT_KEY);
      navigate(loginDestination(params), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_bound') {
        if (err.message.includes('未通过')) window.alert(err.message);
        navigate(`${BIND_PATH}${query}`, { state: { phone } });
      } else {
        const retryable = err instanceof ApiError && (err.code === 'network' || err.status >= 500);
        setCanRetry(retryable);
        if (!retryable) setCode('');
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
          <p>
            {inviteOnly
              ? '用受邀手机号登录，再确认家人邀请。'
              : nextTarget && nextTarget !== '/demo/'
                ? '用已绑定手机号登录，完成后直接回到刚才的页面。'
                : '用已绑定的手机号登录。'}
          </p>
        </header>
        <div className="bd-card bd-form">
          <CodeField
            login
            disabled={busy}
            phone={phone}
            code={code}
            onPhone={(value) => {
              setPhone(value);
              setError('');
              setCanRetry(false);
            }}
            onCode={(value) => {
              setCode(value);
              setError('');
              setCanRetry(false);
            }}
            error={error}
          />
        </div>
        <div className="bd-account-actions">
          <Button type="submit" block loading={busy} disabled={!/^1\d{10}$/.test(phone) || code.length !== 6}>
            {canRetry ? '重试登录' : '登录'}
          </Button>
          <Link className="bd-account-link" to={`${BIND_PATH}${query}`}>
            首次使用，核验住户身份
          </Link>
          {canEnterDemo && demoAvailable === null && (
            <Skeleton>
              <div className="bd-sk-center">
                <Sk w={88} h={20} r={6} />
              </div>
            </Skeleton>
          )}
          {canEnterDemo && demoAvailable === true && (
            <a className="bd-account-link" href="/api/dev/demo-login">
              进入演示
            </a>
          )}
        </div>
      </form>
    </div>
  );
}
