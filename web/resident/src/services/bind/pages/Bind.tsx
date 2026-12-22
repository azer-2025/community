import { ChevronRight, ShieldCheck } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, tokenStore } from '../../../api/client';
import { Button, Emoji, NavBar, useToast } from '../../../components';
import { bind } from '../api';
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
 * 已绑定的居民从「我的」点「再添一套房」进来（?mode=add）：不再收验证码，用已绑定的手机号核对。
 * 对上了换成新的居民令牌，进结果页；对不上（409）、试太多次（429）也进结果页，给物业电话。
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
  const { name, phone, picked, code = '' } = draft;
  const setCode = (v: string) => setDraft((d) => ({ ...d, code: v }));

  useEffect(() => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const ready = !!picked && name.trim() !== '' && (adding || (/^1\d{10}$/.test(phone) && code.length === 6));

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
      if ('pending' in r) {
        sessionStorage.removeItem(DRAFT_KEY);
        sessionStorage.removeItem(BIND_SENT_KEY);
        window.alert('房屋认证已提交物业审核。审核通过后，请使用手机号登录。');
        navigate(adding ? '/demo/' : '/demo/account/login' + query, { replace: true });
        return;
      }
      tokenStore.set(r.token);
      sessionStorage.removeItem(DRAFT_KEY);
      sessionStorage.removeItem(BIND_SENT_KEY);
      const state: ResultState = { ok: true, resident: r.resident };
      navigate(`/demo/account/result${query}`, { replace: true, state });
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

  return (
    <div className="r-page bd-page">
      <NavBar title={adding ? '再添一套房' : '绑定房屋'} />
      <div className="r-scroll bd-scroll">
        <header className="bd-hero bd-in" style={delay(0)}>
          <Emoji e="🏠" size={28} tile={52} color="#3370ff" />
          <h2>{adding ? '再添一套房' : '绑定您的房屋'}</h2>
          <p>用姓名、手机号和房号核对住户身份。</p>
          {!adding && (
            <Link className="bd-account-link" to={`${LOGIN_PATH}${query}`}>
              已绑定？手机号登录
            </Link>
          )}
        </header>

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
          <ChevronRight size={20} className="bd-chev" />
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
            <p className="bd-row bd-note">用您已绑定的手机号核对，不用再收验证码</p>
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
          姓名、手机号用于核验住户身份，手机号会脱敏显示
        </p>
      </div>
      <div className="bd-bar">
        <Button block loading={busy} disabled={!ready} onClick={submit}>
          提交物业审核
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
