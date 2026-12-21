import { Keyboard, Mic, Pin, RotateCcw } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApplePromptComposer, Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { isLocked, speak, stopSpeaking } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { finishPractice, getPractice, type Practice as P, say, startPractice } from '../api';
import { Recorder } from '../recorder';
import { Bubbles } from './Bubbles';

const MAX_SECONDS = 30;

/** 一次练习（D-135）：角色先开口（浏览器读出来）→ 孩子按住说话或打字 → 逐词对照、纠错打分 → 角色回下一句；练完看总分。 */
export default function Practice() {
  const id = Number(useParams().id);
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [loaded, reload, error] = useLoad(() => getPractice(id), [id]);
  const [p, setP] = useState<P | null>(null);
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [audioProblem, setAudioProblem] = useState(false);
  const [text, setText] = useState('');
  const [rec, setRec] = useState<'idle' | 'opening' | 'recording' | 'sending'>('idle');
  const [praise, setPraise] = useState('');
  const recorder = useRef(new Recorder());
  const interaction = useRef(0);
  const opening = useRef(false);
  const stopping = useRef(false);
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
  useEffect(
    () => () => {
      interaction.current++;
      opening.current = false;
      recorder.current.cancel();
      stopSpeaking();
    },
    [],
  );

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!p) return <PracticeSkeleton />;

  const fail = (e: unknown) => {
    if (isLocked(e)) refresh();
    else toast((e as Error).message, 'err');
  };

  const send = async (input: { audio: Blob } | { text: string }) => {
    setRec('sending');
    setPraise('');
    try {
      const r = await say(p.id, input);
      setP({ ...p, turns: [...turns, ...r.turns] });
      setPraise(r.praise);
      setText('');
    } catch (e) {
      fail(e);
    } finally {
      setRec('idle');
    }
  };

  const secureAudio = window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia);
  const canRecord = p.voice_available === true && secureAudio && !audioProblem;
  const down = async (event: PointerEvent<HTMLButtonElement>) => {
    if (rec !== 'idle' || !canRecord || opening.current || stopping.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const attempt = ++interaction.current;
    opening.current = true;
    setRec('opening');
    stopSpeaking();
    try {
      const started = await recorder.current.start(MAX_SECONDS, up);
      if (attempt === interaction.current && started) setRec('recording');
    } catch (e) {
      if (attempt !== interaction.current) return;
      toast((e as Error).message, 'err');
      setAudioProblem(true);
      setMode('text');
      setRec('idle');
    } finally {
      if (attempt === interaction.current) opening.current = false;
    }
  };

  const cancelVoice = () => {
    interaction.current++;
    opening.current = false;
    recorder.current.cancel();
    setRec('idle');
  };

  async function up() {
    if (opening.current) {
      cancelVoice();
      return;
    }
    if (recorder.current.startedAt === 0 || stopping.current) return;
    const attempt = interaction.current;
    stopping.current = true;
    setRec('sending');
    let audio: Blob | null;
    try {
      audio = await recorder.current.stop();
    } catch (e) {
      if (attempt === interaction.current) {
        toast((e as Error).message, 'err');
        setRec('idle');
      }
      return;
    } finally {
      stopping.current = false;
    }
    if (attempt !== interaction.current) return;
    if (!audio) {
      setRec('idle');
      toast('说得太短啦，按住按钮再说', 'err');
      return;
    }
    await send({ audio });
  }

  const finish = async () => {
    try {
      setP(await finishPractice(p.id));
      stopSpeaking();
    } catch (e) {
      fail(e);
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
          going && said > 0 && rec === 'idle' ? (
            <button type="button" className="sp-finish" onClick={finish}>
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
          {going && !canRecord && (
            <span role="status">
              {p.voice_available !== true
                ? '暂不支持录音转写，可先打字练习。'
                : !secureAudio
                  ? '本页无法使用麦克风，在 HTTPS 页面打开后再试。'
                  : '未能打开麦克风，可先打字练习。'}
            </span>
          )}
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
                <strong>表达练习 {p.score} 分</strong>
                <span>
                  {p.band}！练了 {said} 句英语，不含发音评分
                </span>
              </>
            ) : (
              <span>这次还没练习哦</span>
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
          {mode === 'voice' && canRecord ? (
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
                disabled={rec === 'sending'}
                onPointerDown={down}
                onPointerUp={up}
                onPointerCancel={cancelVoice}
                onContextMenu={(e) => e.preventDefault()}
              >
                <Mic size={22} />
                {rec === 'recording'
                  ? '松开发送'
                  : rec === 'sending'
                    ? '老师在听…'
                    : rec === 'opening'
                      ? '等待麦克风…'
                      : '按住说英语'}
              </button>
              <span className="sp-mode-gap" />
            </>
          ) : (
            <>
              <div style={{ flex: 1, minWidth: 0 }}>
                <ApplePromptComposer
                  value={text}
                  onChange={setText}
                  onSubmit={() => {
                    if (text.trim() && rec === 'idle') send({ text });
                  }}
                  maxLength={200}
                  loading={rec === 'sending'}
                  disabled={rec !== 'idle'}
                  placeholder="用英语打一句"
                  ariaLabel="打字说一句"
                  leftActions={
                    p.voice_available === true && secureAudio ? (
                      <button
                        type="button"
                        className="ap-composer-tool is-icon-only"
                        onClick={() => {
                          setAudioProblem(false);
                          setMode('voice');
                        }}
                        aria-label="切换录音"
                      >
                        <Mic size={17} />
                      </button>
                    ) : undefined
                  }
                />
              </div>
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
