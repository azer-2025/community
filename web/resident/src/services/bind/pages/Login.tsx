import { ChevronLeft, Eye, EyeOff, Globe, KeyRound, Lock, ShieldCheck, Smartphone, X } from 'lucide-react';
import { type TouchEvent as RTouchEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, tokenStore } from '../../../api/client';
import { AppleChipGroup, Button, useToast } from '../../../components';
import { useAppLanguage } from '../../../i18n';
import { ApplePhoneInput } from '../ApplePhoneInput';
import { loginResident, loginWithPassword, resetResidentPassword, sendCode, setResidentPassword } from '../api';
import { authQuery, BIND_PATH, familyQuery, loginDestination, safeNext } from '../flow';
import { LOGIN_SENT_KEY } from './CodeField';
import { VoiceWaveHero } from './VoiceWaveHero';

type AuthTab = 'sms' | 'password';
type ScreenMode = 'welcome' | 'auth' | 'set_password' | 'reset_password';

const AUTH_TABS: { value: AuthTab; label: string }[] = [
  { value: 'sms', label: '验证码登录' },
  { value: 'password', label: '密码登录' },
];

export default function Login() {
  const navigate = useNavigate();
  const toast = useToast();
  const { lang, setLang } = useAppLanguage();
  const [params] = useSearchParams();
  const inviteOnly = familyQuery(params.get('invite'));
  const query = authQuery(params);
  const nextTarget = safeNext(params.get('next'));
  const destination = loginDestination(params);

  const [screen, setScreen] = useState<ScreenMode>('welcome');
  const [sheetMounted, setSheetMounted] = useState(false);
  const [sheetShown, setSheetShown] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStartY = useRef<number | null>(null);
  const sheetOpen = screen !== 'welcome';

  useEffect(() => {
    if (sheetOpen) {
      setSheetMounted(true);
      const raf = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setSheetShown(true));
      });
      return () => window.cancelAnimationFrame(raf);
    }
    setSheetShown(false);
    const t = window.setTimeout(() => setSheetMounted(false), 360);
    return () => window.clearTimeout(t);
  }, [sheetOpen]);

  const closeSheet = () => {
    if (screen === 'set_password') return;
    setError('');
    setDragY(0);
    setScreen('welcome');
  };

  const onGrabStart = (e: RTouchEvent<HTMLDivElement>) => {
    if (screen === 'set_password') return;
    dragStartY.current = e.touches[0]?.clientY ?? null;
  };
  const onGrabMove = (e: RTouchEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const dy = (e.touches[0]?.clientY ?? dragStartY.current) - dragStartY.current;
    if (dy > 0) setDragY(dy);
  };
  const onGrabEnd = () => {
    if (dragStartY.current === null) return;
    dragStartY.current = null;
    if (dragY > 88) closeSheet();
    else setDragY(0);
  };
  const [tab, setTab] = useState<AuthTab>('sms');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [devCode, setDevCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingToken, setPendingToken] = useState('');
  const [demoAvailable, setDemoAvailable] = useState(false);

  const canEnterDemo = !inviteOnly && !tokenStore.get() && destination === '/demo/';
  const phoneValid = /^1\d{10}$/.test(phone);

  useEffect(() => {
    if (!canEnterDemo) return;
    const controller = new AbortController();
    void api<{ dev_mode: boolean }>('/api/health', { signal: controller.signal, cache: 'no-store' })
      .then(({ dev_mode }) => setDemoAvailable(dev_mode))
      .catch(() => setDemoAvailable(false));
    return () => controller.abort();
  }, [canEnterDemo]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((c) => (c <= 1 ? 0 : c - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const finishLogin = (tok?: string) => {
    const finalTok = tok || pendingToken;
    if (finalTok) tokenStore.set(finalTok);
    navigate(destination, { replace: true });
  };

  async function handleSendCode() {
    if (sending || cooldown > 0) return;
    if (!phoneValid) {
      setError('请输入 11 位有效手机号');
      return;
    }
    setSending(true);
    setError('');
    try {
      const res = await sendCode(phone, true);
      setCooldown(res.cooldown_seconds || 60);
      if (res.dev_code) {
        setDevCode(res.dev_code);
        toast(`测试验证码：${res.dev_code}`);
      } else {
        setDevCode('');
        toast('验证码已发送至手机，请注意查收');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '验证码发送失败，请稍后重试');
    } finally {
      setSending(false);
    }
  }

  async function handleSmsSubmit() {
    if (busy || !phoneValid || code.length !== 6) return;
    setBusy(true);
    setError('');
    try {
      const result = await loginResident(phone, code);
      sessionStorage.removeItem(LOGIN_SENT_KEY);
      if (result.needs_password) {
        setPendingToken(result.token);
        setPassword('');
        setConfirmPw('');
        setShowPw(false);
        setScreen('set_password');
      } else {
        finishLogin(result.token);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_bound') {
        navigate(`${BIND_PATH}${query}`, { state: { phone } });
      } else {
        setError(err instanceof ApiError ? err.message : '登录失败，请稍后再试');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordSubmit() {
    if (busy || !phoneValid || !password.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await loginWithPassword(phone, password);
      tokenStore.set(result.token);
      finishLogin();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败，请检查账号或密码');
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPasswordSubmit() {
    if (busy) return;
    const pw = password.trim();
    if (pw.length < 6 || pw.length > 20) {
      setError('密码长度需为 6～20 位');
      return;
    }
    if (pw !== confirmPw.trim()) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await setResidentPassword(pw, pendingToken || undefined);
      toast('登录密码已设置');
      finishLogin();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存密码失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPasswordSubmit() {
    if (busy || !phoneValid || code.length !== 6) return;
    const pw = password.trim();
    if (pw.length < 6 || pw.length > 20) {
      setError('新密码长度需为 6～20 位');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await resetResidentPassword(phone, code, pw);
      tokenStore.set(result.token);
      toast('密码已重置并登录');
      finishLogin();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重置密码失败，请稍后再试');
    } finally {
      setBusy(false);
    }
  }

  const onFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (screen === 'set_password') {
      void handleSetPasswordSubmit();
    } else if (screen === 'reset_password') {
      void handleResetPasswordSubmit();
    } else if (tab === 'sms') {
      void handleSmsSubmit();
    } else {
      void handlePasswordSubmit();
    }
  };

  const openAuth = (nextTab: AuthTab) => {
    setTab(nextTab);
    setError('');
    setScreen('auth');
  };

  /* ==================== 极简纯白语音波形欢迎页 + Apple iOS 上拉登录弹窗 ==================== */
  return (
    <div className="r-page bd-welcome-root">
      <div className={`bd-welcome-page${sheetShown ? ' is-sheet-behind' : ''}`}>
        <header className="bd-apple-topbar">
          <span />
          <button
            type="button"
            className="bd-lang-btn"
            data-i18n-skip
            aria-label="Switch Language"
            onClick={() => void setLang(lang === 'zh-CN' ? 'en-US' : 'zh-CN')}
          >
            <Globe size={14} strokeWidth={2.1} aria-hidden="true" />
            <span>{lang === 'zh-CN' ? 'EN' : '中文'}</span>
          </button>
        </header>

        <div className="bd-welcome-body">
          <div className="bd-welcome-hero">
            <VoiceWaveHero />
          </div>

          <div className="bd-welcome-copy">
            <h1>
              汉阳澍社区
              <br />
              开口说说，管家来办
            </h1>
            <p>
              {inviteOnly
                ? '使用受邀手机号登录，完成后即可确认家人关联'
                : nextTarget && nextTarget !== '/demo/'
                  ? '登录后将自动回到刚才访问的页面，一切交给灵邻管家'
                  : '报事报修、生活缴费、家庭规划与健康档案，开口说说，灵邻 AI 自动替你归类办好'}
            </p>
          </div>

          <div className="bd-welcome-actions">
            <button type="button" className="bd-welcome-btn is-enter" onClick={() => openAuth('sms')}>
              <span>进入社区</span>
            </button>

            <footer className="bd-welcome-footer">
              <span>
                继续即表示同意{' '}
                <Link className="bd-welcome-inline-link" to={`${BIND_PATH}${query}`}>
                  绑定真实房号
                </Link>
              </span>
              <span className="bd-welcome-icp">
                武汉灵思芯创科技有限公司 ·{' '}
                <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">
                  鄂ICP备2026052651号-2
                </a>
              </span>
            </footer>
          </div>
        </div>
      </div>

      {/* Apple iOS 弹簧上拉登录弹窗（点击「手机号验证码登录 / 账号密码登录」丝滑拉起） */}
      {sheetMounted && (
        <div className={`bd-login-sheet-wrap${sheetShown ? ' is-open' : ''}`} data-no-drawer>
          <button type="button" className="bd-login-scrim" aria-label="关闭登录弹窗" onClick={closeSheet} />
          <section
            className="bd-login-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="登录灵邻"
            style={dragY > 0 ? { transform: `translate3d(0, ${dragY}px, 0)`, transition: 'none' } : undefined}
          >
            {/* 顶部拉手 + 左右操作按钮 */}
            <div
              className="bd-sheet-head"
              onTouchStart={onGrabStart}
              onTouchMove={onGrabMove}
              onTouchEnd={onGrabEnd}
              onTouchCancel={onGrabEnd}
            >
              <div className="bd-sheet-grabber" aria-hidden="true" />
              <div className="bd-sheet-bar">
                {screen === 'reset_password' ? (
                  <button
                    type="button"
                    className="bd-sheet-icon-btn"
                    aria-label="返回"
                    onClick={() => {
                      setScreen('auth');
                      setTab('password');
                      setError('');
                      setPassword('');
                    }}
                  >
                    <ChevronLeft size={20} strokeWidth={2.2} />
                  </button>
                ) : (
                  <span className="bd-sheet-spacer" />
                )}

                {screen === 'set_password' ? (
                  <button type="button" className="bd-apple-skip" onClick={() => finishLogin()}>
                    先跳过
                  </button>
                ) : (
                  <button type="button" className="bd-sheet-icon-btn" aria-label="关闭" onClick={closeSheet}>
                    <X size={18} strokeWidth={2.3} />
                  </button>
                )}
              </div>
            </div>

            <div className="bd-sheet-scroll">
              <div className="bd-apple-inner bd-pane-in" key={screen}>
                <div className="bd-apple-hero is-sheet">
                  {screen !== 'auth' && (
                    <div className="bd-apple-logo" aria-hidden="true">
                      {screen === 'set_password' ? (
                        <ShieldCheck size={24} strokeWidth={2} />
                      ) : (
                        <KeyRound size={22} strokeWidth={2} />
                      )}
                    </div>
                  )}
                  <h1>
                    {screen === 'set_password'
                      ? '设置登录密码'
                      : screen === 'reset_password'
                        ? '重置登录密码'
                        : '登录灵邻'}
                  </h1>
                  <p>
                    {screen === 'set_password'
                      ? '设置后下次可直接用手机号和密码登录'
                      : screen === 'reset_password'
                        ? '通过手机短信验证码验证后设置新密码'
                        : inviteOnly
                          ? '用受邀手机号登录，完成后确认家人邀请'
                          : nextTarget && nextTarget !== '/demo/'
                            ? '登录后将自动回到刚才访问的页面'
                            : '未注册手机号验证后将自动开通账号'}
                  </p>
                </div>

                <form className="bd-apple-card is-sheet" onSubmit={onFormSubmit} noValidate>
                  {screen === 'auth' && (
                    <div className="bd-apple-seg-wrap">
                      <AppleChipGroup
                        options={AUTH_TABS}
                        value={tab}
                        onChange={(next) => {
                          setTab(next);
                          setError('');
                        }}
                        ariaLabel="选择登录方式"
                        variant="track"
                        fullWidth
                      />
                    </div>
                  )}

                  {screen !== 'set_password' && (
                    <div className="bd-apple-field">
                      <label className="bd-apple-label" htmlFor="bd-phone">
                        手机号
                      </label>
                      <ApplePhoneInput
                        id="bd-phone"
                        value={phone}
                        disabled={busy}
                        placeholder="请输入手机号"
                        onChange={(digits) => {
                          setPhone(digits);
                          setError('');
                        }}
                      />
                    </div>
                  )}

                  {screen === 'auth' ? (
                    <div className="bd-auth-switch-slot">
                      {tab === 'sms' ? (
                        <div className="bd-apple-field bd-tab-fade" key="auth-sms">
                          <div className="bd-apple-label-row">
                            <label className="bd-apple-label" htmlFor="bd-code">
                              短信验证码
                            </label>
                          </div>
                          <div className="bd-apple-input-box">
                            <input
                              id="bd-code"
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={6}
                              placeholder="6 位数字验证码"
                              value={code}
                              disabled={busy}
                              onChange={(e) => {
                                setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                                setError('');
                              }}
                            />
                            <button
                              type="button"
                              className="bd-apple-codebtn"
                              disabled={sending || cooldown > 0 || !phoneValid}
                              onClick={() => void handleSendCode()}
                            >
                              {sending ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                            </button>
                          </div>
                          {devCode && (
                            <p className="bd-apple-devhint">
                              本地测试验证码：<b>{devCode}</b>
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="bd-apple-field bd-tab-fade" key="auth-password">
                          <div className="bd-apple-label-row">
                            <label className="bd-apple-label" htmlFor="bd-pw">
                              密码
                            </label>
                            <button
                              type="button"
                              className="bd-apple-forgot"
                              onClick={() => {
                                setScreen('reset_password');
                                setCode('');
                                setPassword('');
                                setError('');
                              }}
                            >
                              忘记密码？
                            </button>
                          </div>
                          <div className="bd-apple-input-box">
                            <input
                              id="bd-pw"
                              type={showPw ? 'text' : 'password'}
                              autoComplete="current-password"
                              maxLength={20}
                              placeholder="请输入登录密码"
                              value={password}
                              disabled={busy}
                              onChange={(e) => {
                                setPassword(e.target.value);
                                setError('');
                              }}
                            />
                            <button
                              type="button"
                              className="bd-apple-eye"
                              aria-label={showPw ? '隐藏密码' : '显示密码'}
                              onClick={() => setShowPw((v) => !v)}
                            >
                              {showPw ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {screen === 'reset_password' && (
                        <div className="bd-apple-field bd-pane-in" key="code-reset">
                          <div className="bd-apple-label-row">
                            <label className="bd-apple-label" htmlFor="bd-code">
                              短信验证码
                            </label>
                          </div>
                          <div className="bd-apple-input-box">
                            <input
                              id="bd-code"
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={6}
                              placeholder="6 位数字验证码"
                              value={code}
                              disabled={busy}
                              onChange={(e) => {
                                setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                                setError('');
                              }}
                            />
                            <button
                              type="button"
                              className="bd-apple-codebtn"
                              disabled={sending || cooldown > 0 || !phoneValid}
                              onClick={() => void handleSendCode()}
                            >
                              {sending ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                            </button>
                          </div>
                          {devCode && (
                            <p className="bd-apple-devhint">
                              本地测试验证码：<b>{devCode}</b>
                            </p>
                          )}
                        </div>
                      )}

                      <div className="bd-apple-field bd-pane-in" key={`pw-${screen}`}>
                        <div className="bd-apple-label-row">
                          <label className="bd-apple-label" htmlFor="bd-pw">
                            {screen === 'reset_password' ? '新密码' : '登录密码'}
                          </label>
                        </div>
                        <div className="bd-apple-input-box">
                          <input
                            id="bd-pw"
                            type={showPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            maxLength={20}
                            placeholder="请设置 6～20 位密码"
                            value={password}
                            disabled={busy}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              setError('');
                            }}
                          />
                          <button
                            type="button"
                            className="bd-apple-eye"
                            aria-label={showPw ? '隐藏密码' : '显示密码'}
                            onClick={() => setShowPw((v) => !v)}
                          >
                            {showPw ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  {screen === 'set_password' && (
                    <div className="bd-apple-field bd-pane-in">
                      <label className="bd-apple-label" htmlFor="bd-pw2">
                        确认密码
                      </label>
                      <div className="bd-apple-input-box">
                        <input
                          id="bd-pw2"
                          type={showConfirm ? 'text' : 'password'}
                          autoComplete="new-password"
                          maxLength={20}
                          placeholder="请再次输入密码"
                          value={confirmPw}
                          disabled={busy}
                          onChange={(e) => {
                            setConfirmPw(e.target.value);
                            setError('');
                          }}
                        />
                        <button
                          type="button"
                          className="bd-apple-eye"
                          aria-label={showConfirm ? '隐藏密码' : '显示密码'}
                          onClick={() => setShowConfirm((v) => !v)}
                        >
                          {showConfirm ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
                        </button>
                      </div>
                    </div>
                  )}

                  {error && (
                    <p className="bd-apple-err" role="alert">
                      {error}
                    </p>
                  )}

                  <Button
                    type="submit"
                    block
                    className="bd-apple-cta"
                    loading={busy}
                    disabled={
                      screen === 'set_password'
                        ? password.trim().length < 6 || confirmPw.trim().length < 6
                        : screen === 'reset_password'
                          ? !phoneValid || code.length !== 6 || password.trim().length < 6
                          : tab === 'sms'
                            ? !phoneValid || code.length !== 6
                            : !phoneValid || !password.trim()
                    }
                  >
                    {screen === 'set_password'
                      ? '保存密码并进入'
                      : screen === 'reset_password'
                        ? '重置密码并登录'
                        : tab === 'sms'
                          ? '登录 / 注册'
                          : '登录'}
                  </Button>
                </form>

                {screen === 'auth' && (
                  <div className="bd-apple-links">
                    <Link className="bd-apple-sublink" to={`${BIND_PATH}${query}`}>
                      绑定真实房号 / 核验住户身份
                    </Link>
                  </div>
                )}

                <footer className="bd-apple-footer">
                  <span>武汉灵思芯创科技有限公司</span>
                  <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">
                    鄂ICP备2026052651号-2
                  </a>
                </footer>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
