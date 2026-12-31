import { Keyboard, Mic, Pin, RotateCcw } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../../api/client';
import {
  ApplePromptComposer,
  Button,
  Emoji,
  ErrorState,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { isLocked, speak, stopSpeaking } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { BillsHeader } from '../../bills/BillsUi';
import { finishPractice, getPractice, type Practice as P, say, startPractice } from '../api';
import { Recorder } from '../recorder';
import { Bubbles } from './Bubbles';

const MAX_SECONDS = 30;

interface SpeechRecEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: SpeechRecEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecCtor = new () => SpeechRecInstance;

function getSpeechRecognitionCtor(): SpeechRecCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** 一次练习（D-135）：支持原生语音识别（en-US）与录音转写双通道 + 自由切换打字，逐词对照纠错打分。 */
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
  const [liveTranscript, setLiveTranscript] = useState('');
  const [rec, setRec] = useState<'idle' | 'opening' | 'recording' | 'sending'>('idle');
  const [praise, setPraise] = useState('');
  const recorder = useRef(new Recorder());
  const speechRef = useRef<SpeechRecInstance | null>(null);
  const speechTextRef = useRef('');
  const speechModeRef = useRef<'native' | 'speech' | 'asr'>('speech');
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
      try {
        speechRef.current?.abort();
      } catch {
        // ignore
      }
      speechRef.current = null;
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
    setLiveTranscript('');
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
  const SpeechCtor = getSpeechRecognitionCtor();
  const hasNativeVoice = p.voice_available === true && secureAudio;
  const hasSpeechApi = Boolean(SpeechCtor) && window.isSecureContext;
  const hasAnyVoice = (hasNativeVoice || hasSpeechApi || secureAudio) && !audioProblem;

  const cancelVoice = () => {
    interaction.current++;
    opening.current = false;
    recorder.current.cancel();
    try {
      speechRef.current?.abort();
    } catch {
      // ignore
    }
    speechRef.current = null;
    speechTextRef.current = '';
    setLiveTranscript('');
    setRec('idle');
  };

  const down = async (event: PointerEvent<HTMLButtonElement>) => {
    if (rec !== 'idle' || !hasAnyVoice || opening.current || stopping.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const attempt = ++interaction.current;
    stopSpeaking();
    setLiveTranscript('');
    speechTextRef.current = '';

    // 通道 1：后端原生语音转写可用时优先走 WAV 录音
    if (hasNativeVoice) {
      speechModeRef.current = 'native';
      opening.current = true;
      setRec('opening');
      try {
        const started = await recorder.current.start(MAX_SECONDS, () => void up());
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
      return;
    }

    // 通道 2：浏览器原生 Web Speech API（iOS Safari / Chrome 零延迟实时英语识别）
    if (hasSpeechApi && SpeechCtor) {
      speechModeRef.current = 'speech';
      setRec('opening');
      try {
        const sr = new SpeechCtor();
        sr.lang = 'en-US';
        sr.interimResults = true;
        sr.continuous = true;
        sr.maxAlternatives = 1;
        sr.onstart = () => {
          if (attempt === interaction.current) setRec('recording');
        };
        sr.onresult = (e) => {
          if (attempt !== interaction.current) return;
          let full = '';
          for (let i = 0; i < e.results.length; i += 1) {
            full += e.results[i]?.[0]?.transcript ?? '';
          }
          speechTextRef.current = full.trim();
          setLiveTranscript(speechTextRef.current);
        };
        sr.onerror = (e) => {
          if (attempt !== interaction.current) return;
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
            toast('请允许麦克风权限后再试，或切换打字练习', 'err');
            setAudioProblem(true);
            setMode('text');
          } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
            toast('没听清，请靠近麦克风再试一次', 'err');
          }
          setRec('idle');
        };
        sr.onend = () => {
          if (speechRef.current === sr) speechRef.current = null;
        };
        speechRef.current = sr;
        sr.start();
      } catch {
        toast('语音识别启动失败，可先打字练习', 'err');
        setRec('idle');
      }
      return;
    }

    // 通道 3：兜底录音并调用公共 ASR 接口
    speechModeRef.current = 'asr';
    opening.current = true;
    setRec('opening');
    try {
      const started = await recorder.current.start(MAX_SECONDS, () => void up());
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

  async function up() {
    if (speechModeRef.current === 'speech') {
      const sr = speechRef.current;
      speechRef.current = null;
      if (sr) {
        try {
          sr.stop();
        } catch {
          // ignore
        }
      }
      // 等待 260ms 让 Safari 吐出最后一段识别文本
      const attempt = interaction.current;
      await new Promise((r) => window.setTimeout(r, 260));
      if (attempt !== interaction.current) return;
      const saidText = speechTextRef.current.trim();
      speechTextRef.current = '';
      if (!saidText) {
        setLiveTranscript('');
        setRec('idle');
        toast('没听清，按住按钮大声说一句英语吧', 'err');
        return;
      }
      await send({ text: saidText });
      return;
    }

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
    if (speechModeRef.current === 'native') {
      await send({ audio });
      return;
    }
    // 公共 ASR 转文字后发送
    try {
      const fd = new FormData();
      fd.append('file', audio, 'speaking.wav');
      const res = await api<{ text: string }>('/api/companion/asr', { method: 'POST', body: fd });
      const transcript = (res.text || '').trim();
      if (!transcript) {
        setRec('idle');
        toast('没听清，再按住说一遍吧', 'err');
        return;
      }
      await send({ text: transcript });
    } catch (e) {
      setRec('idle');
      toast((e as Error).message || '语音转写失败，可先打字练习', 'err');
    }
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
    <div className="r-page bl-page sp-page">
      <BillsHeader
        title={p.scene.title}
        right={
          going && said > 0 && rec === 'idle' ? (
            <button type="button" className="sp-finish" onClick={finish}>
              练完了
            </button>
          ) : undefined
        }
      />
      <div className="r-scroll">
        <div className="sp-scene-bar">
          <strong>{p.scene.title_en}</strong>
          <span>
            老师扮演 {p.scene.role} · {p.scene.goal}
          </span>
          {going && !hasAnyVoice && (
            <span role="status">
              {!secureAudio ? '本页无法使用麦克风，在 HTTPS 页面打开后再试。' : '未能打开麦克风，可先打字练习。'}
            </span>
          )}
        </div>
        <Bubbles turns={turns} />
        {liveTranscript && rec === 'recording' && (
          <p className="sp-praise kd-rise" aria-live="polite">
            正在识别：{liveTranscript}
          </p>
        )}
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
                  {p.band}！练了 {said} 句英语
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
          {mode === 'voice' && hasAnyVoice ? (
            <>
              <button
                type="button"
                className="sp-mode"
                onClick={() => setMode('text')}
                disabled={rec !== 'idle'}
                aria-label="切换打字输入"
              >
                <Keyboard size={22} />
              </button>
              <button
                type="button"
                className={`sp-hold ${rec}`}
                disabled={rec === 'sending'}
                onPointerDown={down}
                onPointerUp={() => void up()}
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
            <div style={{ flex: 1, minWidth: 0 }}>
              <ApplePromptComposer
                value={text}
                onChange={setText}
                onSubmit={() => {
                  if (text.trim() && rec === 'idle') void send({ text });
                }}
                maxLength={200}
                loading={rec === 'sending'}
                disabled={rec !== 'idle'}
                placeholder="用英语打一句，或点左侧麦克风语音说"
                ariaLabel="打字说一句"
                leftActions={
                  hasAnyVoice || window.isSecureContext ? (
                    <button
                      type="button"
                      className="ap-composer-tool is-icon-only"
                      onClick={() => {
                        setAudioProblem(false);
                        setMode('voice');
                      }}
                      aria-label="切换语音输入"
                    >
                      <Mic size={17} />
                    </button>
                  ) : undefined
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 练习对话骨架 */
function PracticeSkeleton() {
  return (
    <div className="r-page bl-page sp-page">
      <BillsHeader title="口语练习" />
      <Skeleton className="r-scroll">
        <div className="sp-scene-bar sp-sk-bar">
          <Sk w={128} h={18} />
          <Sk w="76%" h={14} />
        </div>
        <div className="sp-bubbles">
          <div className="sp-ai sp-sk-bubble">
            <SkText widths={['88%', '56%']} size={15} gap={11} />
            <Sk w="68%" h={14} />
          </div>
          <div className="sp-sample sp-sk-sample">
            <Sk w="78%" h={15} />
          </div>
        </div>
      </Skeleton>
    </div>
  );
}
