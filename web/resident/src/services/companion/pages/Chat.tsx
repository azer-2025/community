import { Keyboard, Mic, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { chat, getHome, getTurns, recognize, type Turn } from '../api';
import { type Clip, canRecord, speak, stopSpeaking, useRecorder } from '../voice';

/** 陪伴聊天：按住说话 → 转成文字给老人看一眼 → 发出去 → 晚辈口吻回复并朗读。也能打字。 */
export default function Chat() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getHome(), getTurns()]));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [draftSource, setDraftSource] = useState<'text' | 'voice'>('text');
  const [typing, setTyping] = useState(!canRecord());
  const [busy, setBusy] = useState<'' | 'asr' | 'chat'>('');
  const [mute, setMute] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (data) setTurns(data[1]);
  }, [data]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新消息就滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, busy, draft]);
  useEffect(() => stopSpeaking, []);

  const send = async (text: string, source: 'text' | 'voice') => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy('chat');
    setDraft('');
    try {
      const r = await chat(said, source);
      setTurns((t) => [...t, ...r.turns]);
      if (!mute) speak(r.turns[1].text);
    } catch (e) {
      setDraft(said);
      setDraftSource(source);
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const onClip = useCallback(
    async (clip: Clip) => {
      setBusy('asr');
      try {
        const { text } = await recognize(clip.blob);
        setDraft(text);
        setDraftSource('voice');
      } catch (e) {
        toast((e as Error).message, 'err');
      } finally {
        setBusy('');
      }
    },
    [toast],
  );
  const onRecErr = useCallback((m: string) => toast(m, 'err'), [toast]);
  const rec = useRecorder(data?.[0].voice_seconds_max ?? 60, onClip, onRecErr);

  if (error)
    return (
      <div className="r-page cp-page">
        <NavBar title="陪我聊天" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="r-page cp-page">
        <NavBar title="陪我聊天" />
        <ChatSkeleton />
      </div>
    );

  return (
    <div className="r-page cp-page">
      <NavBar
        title="陪我聊天"
        right={
          <button
            type="button"
            className="cp-nav-btn"
            onClick={() => {
              if (!mute) stopSpeaking();
              setMute(!mute);
            }}
            aria-label={mute ? '打开朗读' : '关掉朗读'}
          >
            {mute ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
        }
      />
      <div className="r-scroll cp-chat">
        {turns.length === 0 && (
          <div className="cp-bubble ai">{data[0].name}，您好呀！今天过得怎么样？按住下面的大按钮，跟我说说话吧。</div>
        )}
        {turns.map((t) =>
          t.role === 'elder' ? (
            <div key={t.id} className="cp-bubble me">
              {t.text}
            </div>
          ) : (
            <div key={t.id} className="cp-bubble ai">
              {t.text}
              <span className="cp-ai-foot">
                <em>{t.label}</em>
                <button type="button" onClick={() => speak(t.text)} aria-label="再念一遍">
                  <Volume2 size={18} /> 再念一遍
                </button>
              </span>
            </div>
          ),
        )}
        {busy === 'chat' && (
          <div className="cp-bubble ai cp-typing" role="status" aria-label="正在想">
            <i />
            <i />
            <i />
          </div>
        )}
        {draft && !busy && (
          <div className="cp-draft">
            <p>{draftSource === 'voice' ? '您说的是：' : '要发的话：'}</p>
            <textarea value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} rows={3} />
            <div className="cp-draft-btns">
              <Button kind="ghost" onClick={() => setDraft('')}>
                重说
              </Button>
              <Button onClick={() => void send(draft, draftSource)}>发出去</Button>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="cp-dock">
        {typing ? (
          <form
            className="cp-type"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft, 'text');
            }}
          >
            {canRecord() && (
              <button type="button" className="cp-switch" onClick={() => setTyping(false)} aria-label="改成说话">
                <Mic size={24} />
              </button>
            )}
            <input
              value={draft}
              maxLength={300}
              placeholder="想说什么写在这里"
              onChange={(e) => {
                setDraft(e.target.value);
                setDraftSource('text');
              }}
            />
            <Button type="submit" disabled={!draft.trim() || !!busy}>
              发送
            </Button>
          </form>
        ) : (
          <div className="cp-talk">
            <button type="button" className="cp-switch" onClick={() => setTyping(true)} aria-label="改成打字">
              <Keyboard size={24} />
            </button>
            <button
              type="button"
              className={`cp-hold${rec.recording ? ' on' : ''}`}
              disabled={!!busy}
              onPointerDown={(e) => {
                e.preventDefault();
                stopSpeaking();
                void rec.start();
              }}
              onPointerUp={rec.stop}
              onPointerLeave={rec.stop}
              onPointerCancel={rec.stop}
              onContextMenu={(e) => e.preventDefault()}
            >
              <Mic size={28} />
              {busy === 'asr'
                ? '正在听您说的话…'
                : rec.recording
                  ? `松开发送 · ${rec.elapsed} 秒`
                  : busy === 'chat'
                    ? '正在回您…'
                    : '按住 说话'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 聊天骨架：对话气泡（左白底 AI 多行带「再念一遍」、右橙色我说的一两行）交替，底部按住说话条 */
function ChatSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll cp-chat">
        <div className="cp-bubble me cp-sk-bubble me short">
          <SkText widths={['100%']} size={21} />
        </div>
        <div className="cp-bubble ai cp-sk-bubble">
          <SkText widths={['100%', '96%', '58%']} size={21} gap={13} />
          <span className="cp-ai-foot">
            <Sk w={64} h={16} r={6} />
            <Sk w={104} h={36} r={16} />
          </span>
        </div>
        <div className="cp-bubble me cp-sk-bubble me">
          <SkText widths={['100%']} size={21} />
        </div>
        <div className="cp-bubble ai cp-sk-bubble">
          <SkText widths={['100%', '74%']} size={21} gap={13} />
          <span className="cp-ai-foot">
            <Sk w={64} h={16} r={6} />
            <Sk w={104} h={36} r={16} />
          </span>
        </div>
      </Skeleton>
      <div className="cp-dock">
        <div className="cp-talk">
          <Sk w={52} h={52} r="50%" />
          <Sk h={64} r={32} style={{ flex: 1 }} />
        </div>
      </div>
    </>
  );
}
