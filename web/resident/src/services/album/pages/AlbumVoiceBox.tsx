import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Mic,
  Plus,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../../api/client';
import { canRecord, useRecorder } from '../../companion/voice';
import { type SearchResult, type Summary, searchPhotos } from '../api';
import {
  readVoiceSessions,
  saveVoiceSession,
  useVoiceResidentId,
  VOICE_SESSION_DELETED,
  type VoiceMessage,
} from '../voiceHistory';
import { Picker } from './Picker';

const formats: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
};
function mime(file: Blob & { name?: string }) {
  const type = file.type.split(';')[0].toLowerCase();
  return Object.values(formats).includes(type) ? type : formats[file.name?.split('.').pop()?.toLowerCase() ?? ''];
}

type VoiceProps = { sessionId: string; onNew: () => void; upload: Summary['upload']; voiceReady: boolean };

export function AlbumVoiceBox({ sessionId, onNew, upload, voiceReady }: VoiceProps) {
  const resident = useVoiceResidentId();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const reset = (event: Event) => {
      const detail = (event as CustomEvent<{ residentId: number; sessionId: string }>).detail;
      if (detail?.residentId === resident && detail.sessionId === sessionId) setRevision((n) => n + 1);
    };
    window.addEventListener(VOICE_SESSION_DELETED, reset);
    return () => window.removeEventListener(VOICE_SESSION_DELETED, reset);
  }, [resident, sessionId]);
  return (
    <VoiceBox
      key={revision + ':' + (resident ?? 'unverified')}
      upload={upload}
      voiceReady={voiceReady}
      resident={resident}
      sessionId={sessionId}
      onNew={onNew}
    />
  );
}

function VoiceBox({ resident, sessionId, onNew, upload, voiceReady }: VoiceProps & { resident: number | null }) {
  const [messages, setMessages] = useState<VoiceMessage[]>(
    () => readVoiceSessions(resident).find((entry) => entry.id === sessionId)?.messages ?? [],
  );
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [tip, setTip] = useState('');
  const [result, setResult] = useState<SearchResult>();
  const [refine, setRefine] = useState(false);
  const [expanded, setExpanded] = useState(!!messages.length);
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);
  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenu(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', onEscape);
    };
  }, [menu]);
  const [mic] = useState(() => window.isSecureContext && canRecord());
  const alive = useRef(true);
  const asr = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const thread = useRef<HTMLDivElement>(null);

  const transcribeBlob = async (file: Blob & { name?: string }) => {
    if (!alive.current || !resident) return;
    if (!file.size || file.size > 5 * 1024 * 1024 || !mime(file)) {
      setTip('请选择 5 MB 以内的 WAV、MP3、M4A、WebM 或 OGG 录音。');
      return;
    }
    const type = mime(file);
    const ext = Object.keys(formats).find((key) => formats[key] === type) ?? 'wav';
    const data = new FormData();
    data.append('file', new Blob([file], { type }), `album-voice.${ext}`);
    const controller = new AbortController();
    asr.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 60000);
    setTip('');
    setTranscribing(true);
    try {
      const response = await api<{ text: string }>('/api/companion/asr', {
        method: 'POST',
        body: data,
        signal: controller.signal,
      });
      if (!alive.current) return;
      const text =
        typeof response.text === 'string'
          ? Array.from(response.text.trim().replace(/\s+/g, ' ')).slice(0, 40).join('')
          : '';
      if (!text) {
        setTip('没有识别到内容，请再说一次。');
        return;
      }
      setDraft((previous) => [previous.trim(), text].filter(Boolean).join(' '));
      window.setTimeout(() => composer.current?.focus(), 40);
    } catch (error) {
      if (alive.current)
        setTip(
          error instanceof ApiError && error.status === 503
            ? '语音识别服务暂不可用，请稍后再试。'
            : '这段语音未能转写，请重试。',
        );
    } finally {
      window.clearTimeout(timer);
      if (alive.current) setTranscribing(false);
    }
  };

  const recorder = useRecorder(
    35,
    ({ blob }) => {
      if (cancelledRef.current) {
        cancelledRef.current = false;
        return;
      }
      void transcribeBlob(blob);
    },
    () => {
      if (!alive.current) return;
      setStatus('');
      setTip('没有录到声音，请确认麦克风权限。');
    },
  );
  const busy = !!status || transcribing || recorder.recording;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      asr.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (expanded && thread.current && (messages.length >= 0 || result || tip)) {
      thread.current.scrollTop = thread.current.scrollHeight;
    }
  }, [messages.length, result, expanded, tip]);

  const find = async (query: string, save: boolean, within?: number[]) => {
    if (!resident || busy || !query) return;
    setExpanded(true);
    setTip('');
    if (Array.from(query).length > 40) {
      setTip('找照片的描述请控制在 40 字以内。');
      return;
    }
    setStatus('正在找照片…');
    try {
      const found = await searchPhotos(query, within);
      if (!alive.current) return;
      setResult(found);
      setRefine(false);
      if (save) {
        const reply = found.total
          ? `${within ? '在上次结果里' : ''}找到 ${found.total} 张照片。${found.by === 'keywords' ? '这次按关键词匹配。' : ''}`
          : within
            ? '这批照片里没有符合的，可以换个条件，或重新搜全相册。'
            : '没有找到照片，可以换个时间、人物或场景再试。';
        const next = (
          [
            ...messages,
            { role: 'user', text: query, ...(within ? { within } : {}) },
            { role: 'assistant', text: reply },
          ] satisfies VoiceMessage[]
        ).slice(-40);
        setMessages(next);
        setDraft('');
        if (!saveVoiceSession(resident, sessionId, next)) setTip('结果已显示，但本次会话未能保存。');
      }
    } catch {
      if (alive.current) setTip('暂时没能查找照片，请稍后重试。');
    } finally {
      if (alive.current) setStatus('');
    }
  };

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetDy, setSheetDy] = useState(0);
  const dragRef = useRef<{ y: number; t: number; v: number } | null>(null);
  const last = [...messages].reverse().find((message) => message.role === 'user');
  const wantSheet = expanded && (messages.length > 0 || Boolean(result) || Boolean(status));
  const [sheetMounted, setSheetMounted] = useState(wantSheet);

  useEffect(() => {
    if (wantSheet) {
      setSheetMounted(true);
      setSheetDy(0);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setSheetOpen(true)));
      return () => cancelAnimationFrame(raf);
    }
    setSheetOpen(false);
    setSheetDy(0);
    const timer = window.setTimeout(() => setSheetMounted(false), 380);
    return () => window.clearTimeout(timer);
  }, [wantSheet]);

  const dismissSheet = () => {
    if (busy) return;
    setExpanded(false);
  };

  const onGrabDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { y: e.clientY, t: e.timeStamp, v: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGrabMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const next = Math.max(0, e.clientY - d.y);
    d.v = (next - sheetDy) / Math.max(1, e.timeStamp - d.t);
    d.t = e.timeStamp;
    setSheetDy(next);
  };
  const onGrabUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (sheetDy > 90 || d.v > 0.55) dismissSheet();
    else setSheetDy(0);
  };

  const dragging = dragRef.current !== null;

  return (
    <>
      {sheetMounted && (
        <button
          type="button"
          className={`album-voice-scrim${sheetOpen ? ' is-open' : ''}`}
          aria-label="收起相册助手"
          onClick={dismissSheet}
        />
      )}
      <section
        className={`album-voice${sheetMounted ? ' is-sheet' : ''}${sheetOpen ? ' is-open' : ''}${dragging ? ' is-dragging' : ''}`}
        style={sheetMounted && sheetDy > 0 ? { transform: `translate3d(0, ${sheetDy}px, 0)` } : undefined}
        aria-label="相册 AI 对话"
        ref={root}
      >
        {sheetMounted && (
          <>
            <div
              className="album-voice-grab-zone"
              onPointerDown={onGrabDown}
              onPointerMove={onGrabMove}
              onPointerUp={onGrabUp}
              onPointerCancel={onGrabUp}
            >
              <div className="album-voice-grab" aria-hidden="true" />
              <div className="album-voice-header">
                <strong>相册助手</strong>
                <button
                  type="button"
                  className="album-voice-close"
                  aria-label="收起对话"
                  disabled={busy}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={dismissSheet}
                >
                  <ChevronDown size={18} strokeWidth={2.2} />
                </button>
              </div>
            </div>
            <div className="album-voice-thread" ref={thread} aria-live="polite">
              {messages.map((message, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 对话按顺序追加
                <p className={`album-voice-bubble ${message.role}`} key={i}>
                  {message.text}
                </p>
              ))}
              {!result && last && !draft && (
                <button
                  type="button"
                  className="album-voice-plain"
                  onClick={() => void find(last.text, false, last.within)}
                  disabled={busy}
                >
                  再看上一次结果
                </button>
              )}
              {!!result?.items.length && (
                <div className="album-voice-results">
                  {result.items.slice(0, 4).map((photo, index) => (
                    <Link
                      key={photo.id}
                      to={`/s/album/photo/${photo.id}`}
                      style={{ animationDelay: `${index * 45}ms` }}
                      aria-label={`打开第 ${index + 1} 张照片`}
                    >
                      <img src={photo.thumb} alt="" loading="lazy" />
                    </Link>
                  ))}
                </div>
              )}
              {!!result?.items.length && (
                <button
                  type="button"
                  className={`album-voice-plain${refine ? ' is-active' : ''}`}
                  aria-pressed={refine}
                  disabled={busy}
                  onClick={() => setRefine((current) => !current)}
                >
                  {refine ? '正在限定这批照片 · 点此取消' : `在这 ${result.items.length} 张里继续找`}
                </button>
              )}
              {status && (
                <p className="album-voice-status" role="status">
                  {status}
                </p>
              )}
            </div>
          </>
        )}
        {tip && (
          <div className="album-voice-toast" role="status">
            <span>{tip}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setTip('')}>
              <X size={13} />
            </button>
          </div>
        )}
        {menu && (
          <div className="album-more">
            <Picker limits={upload} label="上传照片" className="album-add-photo">
              <ImagePlus size={20} />
              上传照片
            </Picker>
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                fileInput.current?.click();
              }}
              disabled={!voiceReady}
            >
              <AudioLines size={20} />
              选择录音
            </button>
            <button type="button" onClick={onNew}>
              <MessageSquarePlus size={20} />
              新会话
            </button>
          </div>
        )}
        <form
          className={`album-voice-controls${recorder.recording ? ' is-rec-bar' : ''}${transcribing ? ' is-transcribing' : ''}`}
          onSubmit={(event) => {
            event.preventDefault();
            setMenu(false);
            if (draft.trim()) {
              composer.current?.blur();
              const within = refine ? result?.items.map((photo) => photo.id) : undefined;
              if (refine && !within?.length) return;
              void find(draft.trim(), true, within);
            }
          }}
        >
          <input
            ref={fileInput}
            type="file"
            tabIndex={-1}
            aria-hidden="true"
            accept="audio/mp4,audio/mpeg,audio/wav,audio/aac,audio/ogg,.m4a,.mp3,.wav,.aac,.ogg"
            style={{
              position: 'absolute',
              left: 10,
              bottom: 8,
              width: 38,
              height: 38,
              opacity: 0,
              pointerEvents: 'none',
            }}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void transcribeBlob(file);
            }}
          />
          {transcribing ? (
            <div className="album-rec-row">
              <span className="album-rec-status">
                <Loader2 size={17} strokeWidth={2.2} className="album-rec-spin" aria-hidden="true" />
                <span>正在转写语音…</span>
              </span>
              <button
                type="button"
                className="album-rec-circle"
                aria-label="取消转写"
                onClick={() => {
                  asr.current?.abort();
                  setTranscribing(false);
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
          ) : recorder.recording ? (
            <div className="album-rec-row">
              <button
                type="button"
                className="album-rec-circle"
                aria-label="取消录音"
                onClick={() => {
                  cancelledRef.current = true;
                  recorder.stop();
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
              <div className="album-rec-wave" aria-hidden="true">
                <span className="album-rec-bars">
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </div>
              <button
                type="button"
                className="album-rec-confirm"
                aria-label="完成录音并转文字"
                onClick={() => {
                  cancelledRef.current = false;
                  recorder.stop();
                }}
              >
                <Check size={17} strokeWidth={2.6} />
              </button>
            </div>
          ) : (
            <div className="album-ask-inline">
              <button
                type="button"
                className={`album-ask-icon album-ask-plus${menu ? ' is-open' : ''}`}
                aria-label="更多操作"
                aria-expanded={menu}
                disabled={busy}
                onClick={() => setMenu(!menu)}
              >
                <Plus size={21} strokeWidth={2.1} />
              </button>
              <input
                ref={composer}
                type="text"
                placeholder="告诉我想找的照片"
                aria-label="给相册助手发消息"
                maxLength={500}
                enterKeyHint="send"
                autoComplete="off"
                value={draft}
                disabled={busy || !resident}
                onFocus={() => {
                  setMenu(false);
                  setExpanded(true);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
                }}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setTip('');
                  setExpanded(true);
                }}
              />
              <div className="album-ask-right">
                {draft.trim() ? (
                  <button type="submit" className="album-send" aria-label="发送" disabled={busy || !resident}>
                    <ArrowUp size={18} strokeWidth={2.5} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="album-ask-icon"
                    aria-label={mic ? '开始录音' : '选择语音录音'}
                    onClick={async () => {
                      setMenu(false);
                      if (!mic) {
                        fileInput.current?.click();
                        return;
                      }
                      setTip('');
                      cancelledRef.current = false;
                      try {
                        await recorder.start();
                      } catch {
                        setTip('无法打开麦克风，请检查权限。');
                      }
                    }}
                    disabled={!resident || !voiceReady || !!status}
                  >
                    <Mic size={20} strokeWidth={1.9} />
                  </button>
                )}
              </div>
            </div>
          )}
        </form>
        {!resident && <small>需要验证居民身份，才能开始语音会话。</small>}
        {!!resident && voiceReady && !mic && menu && <small>当前设备可选择本地录音。</small>}
      </section>
    </>
  );
}
