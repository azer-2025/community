import { Keyboard, Mic, Pin, RotateCcw, Send } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { isLocked, speak, stopSpeaking } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { finishPractice, getPractice, type Practice as P, say, startPractice, uploadSpeech } from '../api';
import { Recorder } from '../recorder';
import { Bubbles } from './Bubbles';

const MAX_SECONDS = 30;

/** 一次练习（D-135）：角色先开口（浏览器读出来）→ 孩子按住说话或打字 → 逐词对照、纠错打分 → 角色回下一句；练完看总分。 */
export default function Practice() {
  const id = Number(useParams().id);
  return <PracticeSession key={id} id={id} />;
}

function PracticeSession({ id }: { id: number }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [loaded, reload, error] = useLoad(() => getPractice(id), [id]);
  const [p, setP] = useState<P | null>(null);
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [text, setText] = useState('');
  const [rec, setRec] = useState<'idle' | 'starting' | 'recording' | 'sending' | 'finishing'>('idle');
  const [retryAudio, setRetryAudio] = useState<Blob | null>(null);
  const [praise, setPraise] = useState('');
  const recorder = useRef(new Recorder());
  const pointer = useRef<number | null>(null);
  const active = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const spoken = useRef(0);

  useEffect(() => {
    if (loaded) setP(loaded);
  }, [loaded]);

  // 新来的角色台词自动读一遍
  const turns = p?.turns ?? [];
  const lastAi = [...turns].reverse().find((t) => t.role === 'ai' && !t.blocked);
  useEffect(() => {
    if (p?.status === 'going' && lastAi && lastAi.id !== spoken.current) {
      spoken.current = lastAi.id;
      speak(lastAi.text, 'en-US');
    }
  }, [lastAi, p?.status]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新的一句或鼓励时滚到最下面
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, praise]);
  useEffect(() => {
    const mic = recorder.current;
    active.current = true;
    return () => {
      active.current = false;
      pointer.current = null;
      mic.cancel();
      stopSpeaking();
    };
  }, []);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!p) return <PracticeSkeleton />;

  const fail = (e: unknown) => {
    if (isLocked(e)) refresh();
    else toast((e as Error).message, 'err');
  };

  const send = async (input: { audio: Blob } | { text: string }) => {
    setRec('sending');
    setPraise('');
    setRetryAudio(null);
    try {
      let body: { file_id: number } | { text: string };
      if ('audio' in input) {
        try {
          body = { file_id: await uploadSpeech(input.audio) };
        } catch (e) {
          if (active.current) {
            if (!isLocked(e)) setRetryAudio(input.audio);
            fail(e);
          }
          return;
        }
      } else {
        body = input;
      }
      if (!active.current) return;
      const r = await say(p.id, body);
      if (!active.current) return;
      setP((current) => current && { ...current, turns: [...(current.turns ?? []), ...r.turns] });
      setPraise(r.praise);
      setText('');
    } catch (e) {
      if (active.current) fail(e);
    } finally {
      if (active.current) setRec('idle');
    }
  };

  const down = async (event: PointerEvent<HTMLButtonElement>) => {
    if (rec !== 'idle' || pointer.current !== null || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = event.pointerId;
    setRec('starting');
    stopSpeaking();
    try {
      if (await recorder.current.start(MAX_SECONDS, up)) setRec('recording');
    } catch (e) {
      pointer.current = null;
      setRec('idle');
      toast((e as Error).message, 'err');
      setMode('text');
    }
  };

  async function up() {
    if (pointer.current === null) return;
    pointer.current = null;
    if (!recorder.current.recording) {
      recorder.current.cancel();
      setRec('idle');
      return;
    }
    setRec('sending');
    let audio: Blob | null;
    try {
      audio = await recorder.current.stop();
    } catch (e) {
      if (active.current) {
        toast((e as Error).message, 'err');
        setRec('idle');
      }
      return;
    }
    if (!active.current) return;
    if (!audio) {
      setRec('idle');
      toast('说得太短啦，按住按钮再说', 'err');
      return;
    }
    await send({ audio });
  }

  const cancelPress = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    recorder.current.cancel();
    setRec('idle');
  };

  const finish = async () => {
    setRec('finishing');
    try {
      setP(await finishPractice(p.id));
      setRetryAudio(null);
      stopSpeaking();
    } catch (e) {
      fail(e);
    } finally {
      setRec('idle');
    }
  };
  const again = async () => {
    try {
      const n = await startPractice(p.scene.id);
      navigate(`/s/speaking/p/${n.id}`, { replace: true });
    } catch (e) {
      fail(e);
    }
  };

  const going = p.status === 'going';
  const said = turns.filter((t) => t.role === 'child' && !t.blocked).length;

  return (
    <div className="r-page sp-page">
      <NavBar
        title={p.scene.title}
        right={
          going && said > 0 ? (
            <button type="button" className="sp-finish" disabled={rec !== 'idle'} onClick={finish}>
              练完了
            </button>
          ) : null
        }
      />
      <div className="r-scroll">
        <div className="sp-scene-bar">
          <strong>{p.scene.title_en}</strong>
          <span>
            老师扮演 {p.scene.role} · {p.scene.goal}
          </span>
        </div>
        <Bubbles turns={turns} />
        {praise && <p className="sp-praise kd-rise">{praise}</p>}
        {rec === 'sending' && (
          <div className="sp-thinking">
            <span className="r-spinner" />
            老师在听，等一下下…
          </div>
        )}
        {!going && (
          <div className="r-card sp-result kd-rise">
            <Emoji e="🏆" size={36} />
            {p.score != null ? (
              <>
                <strong>{p.score} 分</strong>
                <span>
                  {p.band}！说了 {said} 句英语
                </span>
              </>
            ) : (
              <span>这次还没开口哦</span>
            )}
            <div className="kd-btns">
              <Button kind="ghost" onClick={() => navigate('/s/speaking/')}>
                换一课
              </Button>
              <Button
                kind="ghost"
                onClick={() =>
                  sendToLearningPlan(navigate, {
                    title: `复练：${p.scene.title}`.slice(0, 24),
                    focus: p.score != null ? `上次 ${p.score} 分，再跟读一轮` : '再来一轮英语口语跟读',
                    subject: 'english',
                    day: 'tomorrow',
                    minutes: 15,
                    source: { kind: 'link', label: '口语陪练', to: `/s/speaking/p/${p.id}` },
                  })
                }
              >
                <Pin size={16} />
                贴到学习规划
              </Button>
              <Button onClick={again}>
                <RotateCcw size={16} />
                再练一次
              </Button>
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      {going && (
        <div className="sp-dock">
          {retryAudio ? (
            <div className="kd-btns sp-retry">
              <Button kind="ghost" onClick={() => setRetryAudio(null)}>
                重新录音
              </Button>
              <Button onClick={() => send({ audio: retryAudio })}>重试上传</Button>
            </div>
          ) : mode === 'voice' ? (
            <>
              <button
                type="button"
                className="sp-mode"
                onClick={() => setMode('text')}
                disabled={rec !== 'idle'}
                aria-label="打字说"
              >
                <Keyboard size={22} />
              </button>
              <button
                type="button"
                className={`sp-hold ${rec}`}
                disabled={rec === 'sending' || rec === 'finishing'}
                onPointerDown={down}
                onPointerUp={(event) => pointer.current === event.pointerId && up()}
                onPointerCancel={cancelPress}
                onLostPointerCapture={cancelPress}
                onContextMenu={(e) => e.preventDefault()}
              >
                <Mic size={22} />
                {rec === 'recording'
                  ? '松开发送'
                  : rec === 'starting'
                    ? '正在打开麦克风…'
                    : rec === 'sending'
                      ? '老师在听…'
                      : '按住说英语'}
              </button>
              <span className="sp-mode-gap" />
            </>
          ) : (
            <>
              <button
                type="button"
                className="sp-mode"
                onClick={() => setMode('voice')}
                disabled={rec !== 'idle'}
                aria-label="按住说话"
              >
                <Mic size={22} />
              </button>
              <input
                className="kd-input sp-text"
                placeholder="用英语打一句"
                aria-label="打字说一句"
                maxLength={200}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && text.trim() && rec === 'idle' && send({ text })}
              />
              <Button
                onClick={() => send({ text })}
                loading={rec === 'sending'}
                disabled={!text.trim() || rec === 'finishing'}
                aria-label="发送"
              >
                <Send size={18} />
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** 练习对话：场景条（英文名、老师扮演谁）、老师一句（英文 + 中文 + 你可以这样说）、孩子一句、底部「按住说英语」 */
function PracticeSkeleton() {
  return (
    <div className="r-page sp-page">
      <NavBar title="口语陪练" />
      <Skeleton className="r-scroll">
        <div className="sp-scene-bar">
          <Sk w="46%" h={16} r={5} style={{ margin: '2px 0 6px' }} />
          <Sk w="78%" h={12} />
        </div>
        <div className="sp-talk">
          <div className="sp-ai sp-sk-ai">
            <div className="sp-bubble">
              <SkText widths={['100%', '62%']} size={17} gap={9} />
              <Sk w="70%" h={12} style={{ marginTop: 8 }} />
              <Sk w={34} h={34} r="50%" className="sp-sk-listen" />
            </div>
            <Sk w="82%" h={36} r={12} />
          </div>
          <div className="sp-kid sp-sk-kid">
            <div className="sp-bubble">
              <Sk w={150} h={17} />
            </div>
          </div>
          <div className="sp-ai sp-sk-ai">
            <div className="sp-bubble">
              <SkText widths={['100%', '44%']} size={17} gap={9} />
              <Sk w="56%" h={12} style={{ marginTop: 8 }} />
              <Sk w={34} h={34} r="50%" className="sp-sk-listen" />
            </div>
          </div>
        </div>
      </Skeleton>
      <div className="sp-dock">
        <Sk w={44} h={44} r="50%" />
        <Sk h={52} r={26} style={{ flex: 1 }} />
        <span className="sp-mode-gap" />
      </div>
    </div>
  );
}
