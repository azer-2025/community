import {
  BookMarked,
  Camera,
  ChevronRight,
  CircleAlert,
  ImageUp,
  Keyboard,
  Lightbulb,
  LogOut,
  MessageCircleMore,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  ErrorState,
  type Photo,
  Sk,
  Skeleton,
  shrinkPhoto,
  useLoad,
  useTitle,
  useToast,
} from '../../../components';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { useSession } from '../../../shell/session';
import { askText, exitCode, exitKidsMode, kidsMe, myQuestions, type Question, recognize } from '../api';
import { isLocked, TimeLeft, useClock } from '../clock';

type Step =
  | { s: 'pick' }
  | { s: 'typing' }
  | { s: 'reading'; photo: Photo }
  | { s: 'done'; photo: Photo; q: Question }
  | { s: 'failed'; photo: Photo; error: string };

/** 儿童模式下的成长伙伴首页（B3-49）：拍一道题或打字问 → 核对认出的题 → 进讲题对话；错题本、知识点讲解、接着讲。 */
export default function Kids() {
  useTitle('成长伙伴');
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useClock();
  const [me, reload, error] = useLoad(kidsMe);
  const [recent] = useLoad(myQuestions);
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const photo = step.s === 'reading' || step.s === 'done' || step.s === 'failed' ? step.photo : null;
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  if (error) return <ErrorState message={error} onRetry={reload} />;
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
      if (isLocked(e)) {
        setStep({ s: 'pick' });
        refresh();
        return;
      }
      setStep({ s: 'failed', photo: p, error: (e as Error).message });
    }
  };
  const again = () => input.current?.click();
  const sendText = async () => {
    setBusy(true);
    try {
      const q = await askText(text);
      navigate(`/s/study/q/${q.id}`);
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  const going = (recent ?? []).filter((q) => !q.solved && q.turn_count > 0).slice(0, 3);

  return (
    <div className="r-page st-kids">
      <div className="r-scroll">
        {me ? (
          <div className="st-kids-head">
            <span className="st-avatar big st-pop">{me.nickname.slice(0, 1)}</span>
            <h2>{me.nickname}，今天哪道题想一起看看？</h2>
            <p>{me.grade}</p>
            <TimeLeft />
          </div>
        ) : (
          <KidsHeadSkeleton />
        )}
        <KidsSwitch current="study" />

        {step.s === 'pick' && (
          <div className="st-ask st-rise">
            <button type="button" className="st-shoot" onClick={again}>
              <span className="st-shoot-icon">
                <Camera size={38} strokeWidth={1.6} />
              </span>
              <strong>拍一道题</strong>
              <small>把一道题拍清楚，别的题尽量不拍进来</small>
            </button>
            <button type="button" className="st-type" onClick={() => setStep({ s: 'typing' })}>
              <Keyboard size={20} />
              不方便拍？打字问
            </button>
          </div>
        )}

        {step.s === 'typing' && (
          <div className="r-card st-result st-rise">
            <h3>
              <Keyboard size={18} />
              把题目写下来
            </h3>
            <textarea
              className="st-textarea"
              rows={4}
              maxLength={300}
              placeholder="比如：一个数的3倍是42，这个数是多少？"
              aria-label="题目"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="st-confirm-btns">
              <Button kind="ghost" onClick={() => setStep({ s: 'pick' })} disabled={busy}>
                算了
              </Button>
              <Button onClick={sendText} loading={busy} disabled={!text.trim()}>
                开始讲
              </Button>
            </div>
          </div>
        )}

        {photo && (
          <figure className="st-photo st-rise">
            <img src={photo.url} alt="拍的题" />
            {step.s === 'reading' && (
              <figcaption>
                <span className="st-scan" />
                <span className="r-spinner" />
                正在认题，等几秒…
              </figcaption>
            )}
          </figure>
        )}

        {step.s === 'done' && (
          <div className="r-card st-result st-rise">
            <h3>
              <Sparkles size={18} />
              我认出来的题目
            </h3>
            {step.q.figure && <p className="st-figure">图上有：{step.q.figure}</p>}
            <p className="st-question">{step.q.question}</p>
            <Button block onClick={() => navigate(`/s/study/q/${step.q.id}`)}>
              <MessageCircleMore size={18} />
              对，就讲这道
            </Button>
            <Button kind="ghost" block onClick={again}>
              <ImageUp size={18} />
              认错了，重拍
            </Button>
          </div>
        )}

        {step.s === 'failed' && (
          <div className="r-card st-result err st-rise">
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

        <div className="st-tiles">
          <Link to="/s/study/wrong" className="st-tile wrong">
            <BookMarked size={24} />
            <strong>错题本</strong>
            <small>不会的题都在这</small>
          </Link>
          <Link to="/s/study/explain" className="st-tile idea">
            <Lightbulb size={24} />
            <strong>讲讲知识点</strong>
            <small>弄懂一个概念</small>
          </Link>
        </div>

        {!recent && <GoingSkeleton />}
        {going.length > 0 && (
          <>
            <h3 className="r-sec-title">接着讲</h3>
            <div className="st-list">
              {going.map((q) => (
                <Link key={q.id} to={`/s/study/q/${q.id}`} className="r-card st-row">
                  <span className="st-row-text">
                    <strong>{q.question}</strong>
                    <small>{q.knowledge || q.subject || '还没讲完'}</small>
                  </span>
                  <ChevronRight size={18} />
                </Link>
              ))}
            </div>
          </>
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

/** 孩子的称呼、年级还没回来时：大头像圆、问候语一行、年级一小行，时间条照常（自己加载） */
function KidsHeadSkeleton() {
  return (
    <Skeleton className="st-kids-head st-sk-head">
      <Sk w={64} h={64} className="st-sk-blue" />
      <Sk w={250} h={21} style={{ margin: '14px 0 6px' }} />
      <Sk w={52} h={15} />
      <Sk w={164} h={28} className="st-sk-blue" style={{ marginTop: 12 }} />
    </Skeleton>
  );
}

/** 「接着讲」还没回来：标题照常，两行没讲完的题（题目一行、知识点一小行） */
function GoingSkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">接着讲</h3>
      <div className="st-list">
        {['78%', '84%'].map((w) => (
          <div key={w} className="r-card st-row">
            <span className="st-row-text st-sk-gap">
              <Sk w={w} h={17} />
              <Sk w={52} h={13} />
            </span>
            <Sk w={18} h={18} r={4} />
          </div>
        ))}
      </div>
    </Skeleton>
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
        <button type="button" className="st-exit-link" onClick={send} disabled={busy}>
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
