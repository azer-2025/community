import { Camera, CircleAlert, ImageUp, LogOut, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, type Photo, shrinkPhoto, useLoad, useTitle, useToast } from '../../../components';
import { useSession } from '../../../shell/session';
import { exitCode, exitKidsMode, kidsMe, type Question, recognize } from '../api';

type Step =
  | { s: 'pick' }
  | { s: 'reading'; photo: Photo }
  | { s: 'done'; photo: Photo; q: Question }
  | { s: 'failed'; photo: Photo; error: string };

/** 儿童模式下的成长伙伴（B2-53）：拍一道题 → 认出题目给孩子核对。讲题对话在 B3-49 接上。 */
export default function Kids() {
  useTitle('成长伙伴');
  const toast = useToast();
  const [me, reload, error] = useLoad(kidsMe);
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const input = useRef<HTMLInputElement>(null);
  const photo = step.s === 'pick' ? null : step.photo;
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!me) return <Loading />;

  const pick = async (file: File) => {
    let p: Photo;
    try {
      p = await shrinkPhoto(file);
    } catch (e) {
      toast((e as Error).message, 'err');
      return;
    }
    setStep({ s: 'reading', photo: p });
    try {
      setStep({ s: 'done', photo: p, q: await recognize(p.blob) });
    } catch (e) {
      setStep({ s: 'failed', photo: p, error: (e as Error).message });
    }
  };
  const again = () => input.current?.click();

  return (
    <div className="r-page st-kids">
      <div className="r-scroll">
        <div className="st-kids-head">
          <span className="st-avatar big">{me.nickname.slice(0, 1)}</span>
          <h2>{me.nickname}，今天哪道题想一起看看？</h2>
          <p>{me.grade}</p>
        </div>

        {step.s === 'pick' && (
          <button className="st-shoot" onClick={again}>
            <Camera size={40} strokeWidth={1.6} />
            <strong>拍一道题</strong>
            <small>把一道题拍清楚，别的题尽量不拍进来</small>
          </button>
        )}

        {step.s !== 'pick' && (
          <figure className="st-photo">
            <img src={step.photo.url} alt="拍的题" />
            {step.s === 'reading' && (
              <figcaption>
                <span className="r-spinner" />
                正在认题，等几秒…
              </figcaption>
            )}
          </figure>
        )}

        {step.s === 'done' && (
          <div className="r-card st-result">
            <h3>
              <Sparkles size={18} />
              我认出来的题目
            </h3>
            {step.q.figure && <p className="st-figure">图上有：{step.q.figure}</p>}
            <p className="st-question">{step.q.question}</p>
            <p className="st-note">讲题功能还在做，做好后从这里接着一步一步讲。认错了可以重拍。</p>
            <Button kind="ghost" block onClick={again}>
              <ImageUp size={18} />
              再拍一道
            </Button>
          </div>
        )}

        {step.s === 'failed' && (
          <div className="r-card st-result err">
            <h3>
              <CircleAlert size={18} />
              {step.error}
            </h3>
            <Button block onClick={again}>
              <RotateCcw size={18} />
              重拍
            </Button>
          </div>
        )}

        <ExitKids />
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pick(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** 页面最下面给家长的退出入口：验证码发到开启儿童模式的家长手机上（D-207）。退出后家长要重新登录。 */
function ExitKids() {
  const toast = useToast();
  const navigate = useNavigate();
  const { leaveKids } = useSession();
  const [sent, setSent] = useState<{ phone: string; dev_code?: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      setSent(await exitCode());
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const exit = async () => {
    setBusy(true);
    try {
      await exitKidsMode(code);
      leaveKids();
      toast('已退出儿童模式，请家长重新登录');
      navigate('/', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  if (!sent)
    return (
      <div className="st-exit">
        <button className="st-exit-link" onClick={send} disabled={busy}>
          <LogOut size={15} />
          家长：退出儿童模式
        </button>
      </div>
    );
  return (
    <div className="st-exit r-card">
      <p>
        验证码已发到家长手机 {sent.phone}
        {sent.dev_code && <small>开发模式不发短信，验证码是 {sent.dev_code}</small>}
      </p>
      <input
        className="st-input st-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="6 位验证码"
        aria-label="验证码"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      />
      <div className="st-confirm-btns">
        <Button kind="ghost" onClick={() => setSent(null)} disabled={busy}>
          不退出
        </Button>
        <Button kind="danger" onClick={exit} loading={busy} disabled={code.length !== 6}>
          退出儿童模式
        </Button>
      </div>
    </div>
  );
}
