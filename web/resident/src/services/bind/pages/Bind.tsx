import { ChevronRight, Eye, EyeOff, Home, ShieldCheck } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, tokenStore } from '../../../api/client';
import { Button, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { type Bound, bind, setResidentPassword } from '../api';
import { authQuery, LOGIN_PATH } from '../flow';
import { BIND_SENT_KEY, CodeField } from './CodeField';
import { HousePicker, type Picked } from './HousePicker';
import type { ResultState } from './Result';

/** 填了一半去看结果、再点「重新填写」回来时还在（验证码 5 分钟内有效，也留着，改了名字直接再提交） */
const DRAFT_KEY = 'hys-bind-draft';
interface Draft {
  name: string;
  phone: string;
  code?: string;
  picked?: Picked;
}
function loadDraft(): Draft {
  try {
    return { name: '', phone: '', ...JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}') };
  } catch {
    return { name: '', phone: '' };
  }
}

const delay = (i: number) => ({ '--i': i }) as CSSProperties;

/**
 * 绑定房屋（A3-14～A3-16，D-128）：选房 + 姓名 + 手机号验证码，和物业台账核对。
 */
export default function Bind() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const query = authQuery(params);
  const adding = params.get('mode') === 'add' && !!tokenStore.get();
  const initialPhone = (useLocation().state as { phone?: string } | null)?.phone;
  const [draft, setDraft] = useState(() => {
    const saved = loadDraft();
    return initialPhone && saved.phone !== initialPhone ? { ...saved, phone: initialPhone, code: '' } : saved;
  });
  const [codeError, setCodeError] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingBound, setPendingBound] = useState<Bound | null>(null);
  const [pw, setPw] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const { name, phone, picked, code = '' } = draft;
  const setCode = (v: string) => setDraft((d) => ({ ...d, code: v }));

  useEffect(() => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const ready = !!picked && name.trim() !== '' && (adding || (/^1\d{10}$/.test(phone) && code.length === 6));

  const completeBind = (r: Bound) => {
    tokenStore.set(r.token);
    sessionStorage.removeItem(DRAFT_KEY);
    sessionStorage.removeItem(BIND_SENT_KEY);
    const state: ResultState = { ok: true, resident: r.resident };
    navigate(`/demo/account/result${query}`, { replace: true, state });
  };

  const submit = async () => {
    if (!picked || !ready || busy) return;
    setBusy(true);
    setCodeError('');
    try {
      const r = await bind({
        name: name.trim(),
        house_id: Number(picked.room.id),
        ...(adding ? {} : { phone, code }),
      });
      if (!adding && r.needs_password) {
        sessionStorage.removeItem(DRAFT_KEY);
        sessionStorage.removeItem(BIND_SENT_KEY);
        setPendingBound(r);
        setPw('');
        setPwConfirm('');
        setPwError('');
      } else {
        completeBind(r);
      }
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, '没有提交成功，请稍后再试');
      if (e.status === 409 || e.status === 429) {
        const state: ResultState = { ok: false, message: e.message, locked: e.status === 429 };
        navigate(`/demo/account/result${query}`, { state });
      } else if (e.status === 400 && e.message.includes('验证码')) {
        setCodeError(e.message);
        setCode('');
      } else {
        toast(e.message, 'err');
      }
    } finally {
      setBusy(false);
    }
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingBound || pwBusy) return;
    const clean = pw.trim();
    if (clean.length < 6 || clean.length > 20) {
      setPwError('密码长度需为 6～20 位');
      return;
    }
    if (clean !== pwConfirm.trim()) {
      setPwError('两次输入的密码不一致');
      return;
    }
    setPwBusy(true);
    setPwError('');
    try {
      await setResidentPassword(clean, pendingBound.token);
      toast('初始密码已设置');
      completeBind(pendingBound);
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : '设置密码失败，请稍后再试');
    } finally {
      setPwBusy(false);
    }
  };

  if (pendingBound) {
    return (
      <div className="r-page bd-apple-page">
        <header className="bd-apple-topbar">
          <span />
          <button type="button" className="bd-apple-skip" onClick={() => completeBind(pendingBound)}>
            先跳过
          </button>
        </header>
        <div className="r-scroll bd-apple-scroll">
          <div className="bd-apple-inner">
            <div className="bd-apple-hero">
              <div className="bd-apple-logo" aria-hidden="true">
                <ShieldCheck size={28} strokeWidth={1.9} />
              </div>
              <h1>设置初始密码</h1>
              <p>房屋已绑定成功，设置密码后下次可直接用手机号和密码登录</p>
            </div>
            <form className="bd-apple-card bd-pane-in" onSubmit={submitPassword} noValidate>
              <div className="bd-apple-field">
                <label className="bd-apple-label" htmlFor="bd-init-pw">
                  登录密码
                </label>
                <div className="bd-apple-input-box">
                  <input
                    id="bd-init-pw"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={20}
                    placeholder="请设置 6～20 位密码"
                    value={pw}
                    disabled={pwBusy}
                    onChange={(e) => {
                      setPw(e.target.value);
                      setPwError('');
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
              <div className="bd-apple-field">
                <label className="bd-apple-label" htmlFor="bd-init-pw2">
                  确认密码
                </label>
                <div className="bd-apple-input-box">
                  <input
                    id="bd-init-pw2"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={20}
                    placeholder="请再次输入密码"
                    value={pwConfirm}
                    disabled={pwBusy}
                    onChange={(e) => {
                      setPwConfirm(e.target.value);
                      setPwError('');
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
              {pwError && (
                <p className="bd-apple-err" role="alert">
                  {pwError}
                </p>
              )}
              <Button
                type="submit"
                block
                className="bd-apple-cta"
                loading={pwBusy}
                disabled={pw.trim().length < 6 || pwConfirm.trim().length < 6}
              >
                保存密码并完成绑定
              </Button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="r-page bd-page">
      <BillsHeader
        title={adding ? '再添一套房' : '绑定房屋'}
        right={
          !adding ? (
            <Link className="bd-head-pill" to={`${LOGIN_PATH}${query}`}>
              手机号登录
            </Link>
          ) : undefined
        }
      />
      <div className="r-scroll bd-scroll">
        <p className="bd-lead bd-in" style={delay(0)}>
          与物业住户台账核对姓名、手机号和房号后自动开通居民权限。
        </p>

        <h3 className="bd-sec bd-in" style={delay(1)}>
          房屋
        </h3>
        <button
          type="button"
          className="bd-card bd-house bd-in"
          style={delay(2)}
          disabled={busy}
          onClick={() => setPicking(true)}
        >
          <span className="bd-house-ic" aria-hidden="true">
            <Home size={18} strokeWidth={2} />
          </span>
          {picked ? (
            <span className="bd-house-val">
              <b>
                {picked.building.name} {picked.unit.name}
              </b>
              <span className="bd-room">{picked.room.name}</span>
            </span>
          ) : (
            <span className="bd-house-ph">选择楼栋、单元、房号</span>
          )}
          <ChevronRight size={19} className="bd-chev" />
        </button>

        <h3 className="bd-sec bd-in" style={delay(3)}>
          住户信息
        </h3>
        <div className="bd-card bd-form bd-in" style={delay(4)}>
          <label className="bd-row">
            <span className="bd-label">姓名</span>
            <input
              className="bd-input"
              autoComplete="name"
              maxLength={40}
              disabled={busy}
              placeholder="和物业登记的一致"
              value={name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          {adding ? (
            <p className="bd-row bd-note">沿用您已绑定的手机号核对，无需再次输入验证码</p>
          ) : (
            <CodeField
              disabled={busy}
              phone={phone}
              onPhone={(v) => {
                setCodeError('');
                set({ phone: v, code: '' });
              }}
              code={code}
              onCode={(v) => {
                setCode(v);
                setCodeError('');
              }}
              error={codeError}
            />
          )}
        </div>

        <p className="bd-privacy bd-in" style={delay(5)}>
          <ShieldCheck size={15} />
          姓名与手机号仅用于住户身份核验，展示时全程脱敏
        </p>
      </div>
      <div className="bd-bar">
        <Button block loading={busy} disabled={!ready} onClick={submit}>
          {adding ? '确认添加' : '核验并绑定'}
        </Button>
      </div>
      <HousePicker
        open={picking}
        initial={picked}
        onClose={() => setPicking(false)}
        onPick={(p) => {
          set({ picked: p });
          setPicking(false);
        }}
      />
    </div>
  );
}
