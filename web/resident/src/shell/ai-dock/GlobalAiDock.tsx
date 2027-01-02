import {
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronDown,
  Folder,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api, clearApiCache, tokenStore, useResidentToken } from '../../api/client';
import { AiMarkdown, AiReasoning, type AiToolAction, AiToolCard } from '../../demo/ai-elements/AiElements';
import { canRecord, useRecorder } from '../../services/companion/voice';
import {
  consumePendingServiceAiAction,
  listAllServiceAiSessions,
  newServiceSessionId,
  resolveServiceAiMeta,
  SERVICE_AI_EVENT,
  type ServiceAiAction,
  type ServiceAiMsg,
  type ServiceAiSession,
  saveServiceAiSession,
} from './service-ai-store';
import './global-ai-dock.css';

const VOICE_FORMATS: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
};

function voiceMime(file: Blob & { name?: string }) {
  const type = file.type.split(';')[0].toLowerCase();
  return Object.values(VOICE_FORMATS).includes(type)
    ? type
    : VOICE_FORMATS[file.name?.split('.').pop()?.toLowerCase() ?? ''];
}

export function GlobalAiDock() {
  const token = useResidentToken();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const meta = resolveServiceAiMeta(pathname);
  const metaKey = meta?.key ?? null;

  const [draft, setDraft] = useState('');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [menu, setMenu] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetDy, setSheetDy] = useState(0);
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [sessionId, setSessionId] = useState(() => newServiceSessionId());
  const [convId, setConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ServiceAiMsg[]>([]);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [mic] = useState(() => window.isSecureContext && canRecord());

  const inputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ y: number; t: number; v: number } | null>(null);
  const asrRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);
  const lastServiceKeyRef = useRef<string | null>(null);

  // 全站监听手机输入法（visualViewport）：软键盘弹起时让底部 AI 输入框与对话抽屉紧贴键盘上方，绝不被遮挡
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const sync = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const open = kb > 60;
      const vvTop = Math.max(0, Math.round(vv.offsetTop));
      const vvH = Math.round(vv.height);
      root.style.setProperty('--gai-kb', `${open ? kb : 0}px`);
      root.style.setProperty('--gai-vv-h', `${vvH}px`);
      root.style.setProperty('--ap-vv-top', `${vvTop}px`);
      root.style.setProperty('--ap-vv-h', `${vvH}px`);
      root.classList.toggle('gai-kb-open', open);
    };
    const delayed = () => {
      sync();
      window.setTimeout(sync, 120);
      window.setTimeout(sync, 280);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    window.addEventListener('focusin', delayed);
    window.addEventListener('focusout', delayed);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('focusin', delayed);
      window.removeEventListener('focusout', delayed);
      root.style.removeProperty('--gai-kb');
      root.style.removeProperty('--gai-vv-h');
      root.style.removeProperty('--ap-vv-top');
      root.style.removeProperty('--ap-vv-h');
      root.classList.remove('gai-kb-open');
    };
  }, []);

  // 切换不同服务页面时重置为该服务的全新会话（除非正在响应侧边栏的打开历史指令）
  useEffect(() => {
    if (!metaKey) {
      setExpanded(false);
      setMenu(false);
      return;
    }
    if (lastServiceKeyRef.current && lastServiceKeyRef.current !== metaKey) {
      setExpanded(false);
      setMenu(false);
      setSessionId(newServiceSessionId());
      setConvId(null);
      setMessages([]);
    }
    lastServiceKeyRef.current = metaKey;
  }, [metaKey]);

  // 监听侧边栏点击「项目文件夹会话」或「项目新建」指令
  useEffect(() => {
    const apply = (action: ServiceAiAction | null) => {
      if (!action || action.type === 'updated') return;
      if (action.type === 'open') {
        const found = listAllServiceAiSessions().find((s) => s.id === action.sessionId);
        if (found) {
          setSessionId(found.id);
          setConvId(found.convId);
          setMessages(found.messages);
          setExpanded(true);
        }
      } else if (action.type === 'new') {
        setSessionId(newServiceSessionId());
        setConvId(null);
        setMessages([]);
        setExpanded(false);
        window.setTimeout(() => inputRef.current?.focus(), 140);
      }
    };
    apply(consumePendingServiceAiAction());
    const onEvt = (ev: Event) => {
      const detail = (ev as CustomEvent<ServiceAiAction>).detail;
      if (detail && detail.type !== 'updated') {
        consumePendingServiceAiAction();
        apply(detail);
      }
    };
    window.addEventListener(SERVICE_AI_EVENT, onEvt);
    return () => window.removeEventListener(SERVICE_AI_EVENT, onEvt);
  }, []);

  const wantSheet = Boolean(meta) && expanded && (messages.length > 0 || busy);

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

  useEffect(() => {
    const el = threadRef.current;
    if (el && messages.length > 0) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const transcribeBlob = async (file: Blob & { name?: string }) => {
    const type = voiceMime(file);
    if (!file.size || file.size > 5 * 1024 * 1024 || !type) return;
    const ext = Object.keys(VOICE_FORMATS).find((k) => VOICE_FORMATS[k] === type) ?? 'wav';
    const data = new FormData();
    data.append('file', new Blob([file], { type }), `service-voice.${ext}`);
    const ctrl = new AbortController();
    asrRef.current = ctrl;
    const timer = window.setTimeout(() => ctrl.abort(), 60_000);
    setTranscribing(true);
    try {
      const res = await api<{ text: string }>('/api/companion/asr', {
        method: 'POST',
        body: data,
        signal: ctrl.signal,
      });
      const heard = typeof res.text === 'string' ? res.text.trim().replace(/\s+/g, ' ') : '';
      if (heard) {
        setDraft((prev) => [prev.trim(), heard].filter(Boolean).join(' '));
        window.setTimeout(() => inputRef.current?.focus(), 40);
      }
    } catch {
      // 忽略识别失败
    } finally {
      window.clearTimeout(timer);
      setTranscribing(false);
    }
  };

  const recorder = useRecorder(
    60,
    ({ blob }) => {
      if (cancelledRef.current) {
        cancelledRef.current = false;
        return;
      }
      void transcribeBlob(blob);
    },
    () => undefined,
  );

  if (!token || !meta) return null;

  const pickPhoto = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file: f, url: URL.createObjectURL(f) };
    });
    setMenu(false);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const clearPhoto = () => {
    setPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const startNew = () => {
    setMenu(false);
    clearPhoto();
    setSessionId(newServiceSessionId());
    setConvId(null);
    setMessages([]);
    setExpanded(false);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const send = async (rawText: string) => {
    const cleanText = rawText.trim();
    const attached = photo;
    if ((!cleanText && !attached) || busy) return;
    const text = cleanText || '请帮我看看这张图片并处理';
    setMenu(false);
    setDraft('');
    setPhoto(null);
    setExpanded(true);
    setBusy(true);

    const userMsg: ServiceAiMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      photo: attached?.url,
    };
    const aiId = `a-${Date.now() + 1}`;
    const aiPlaceholder: ServiceAiMsg = {
      id: aiId,
      role: 'assistant',
      text: '',
      reasoning: '',
      thinkingSec: 0,
      steps: [],
    };
    const nextList = [...messages, userMsg, aiPlaceholder];
    setMessages(nextList);
    setStreamingMsgId(aiId);

    const t0 = performance.now();
    let cid = convId;
    const isFirstTurn = messages.length === 0;
    const persistTitle = (messages[0]?.text || text).slice(0, 28);

    const persist = (finalMsgs: ServiceAiMsg[], finalCid: number | null) => {
      const rec: ServiceAiSession = {
        id: sessionId,
        convId: finalCid,
        serviceKey: meta.key,
        serviceName: meta.name,
        path: pathname,
        title: persistTitle,
        updatedAt: Date.now(),
        messages: finalMsgs,
      };
      saveServiceAiSession(rec);
    };

    try {
      if (!cid) {
        const created = await api<{ id: number }>('/api/ai/conversations', {
          method: 'POST',
          json: { title: `[${meta.name}] ${text.slice(0, 18)}` },
        });
        cid = created.id;
        setConvId(cid);
      }

      const basePrompt = attached ? `【用户上传了图片：${attached.file.name || '现场照片'}】${text}` : text;
      const promptToSend = isFirstTurn ? `【当前所在服务：${meta.name}】${basePrompt}` : basePrompt;
      let accContent = '';
      let accReasoning = '';
      let accSteps: { label: string; done: boolean }[] = [];
      let accActions: AiToolAction[] = [];
      let thinkEnd = 0;

      const patchAi = (patchObj: Partial<ServiceAiMsg>) => {
        setMessages((cur) => cur.map((m) => (m.id === aiId ? { ...m, ...patchObj } : m)));
      };

      const runStream = async () => {
        const resp = await fetch(`/api/ai/conversations/${cid}/messages/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenStore.get()}`,
          },
          body: JSON.stringify({ text: promptToSend, mode: 'think' }),
          signal: AbortSignal.timeout(90_000),
        });

        if (!resp.ok || !resp.body) {
          throw new ApiError(resp.status, 'AI 助手暂时不可用，请稍后重试');
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';

        const handleLine = (raw: string) => {
          if (!raw.startsWith('data:')) return;
          const str = raw.slice(5).trim();
          if (!str || str === '[DONE]') return;
          let evt: {
            type?: string;
            text?: string;
            label?: string;
            message?: string;
            actions?: AiToolAction[];
            reasoning?: string;
          };
          try {
            evt = JSON.parse(str);
          } catch {
            return;
          }
          if (evt.type === 'reasoning_delta' && evt.text) {
            accReasoning += evt.text;
            patchAi({ reasoning: accReasoning });
          } else if (evt.type === 'tool_start' && evt.label) {
            accSteps = [...accSteps, { label: evt.label, done: false }];
            patchAi({ steps: accSteps });
          } else if (evt.type === 'tool_done' && evt.label) {
            const idx = accSteps.length - 1;
            accSteps =
              idx >= 0 && !accSteps[idx].done
                ? [...accSteps.slice(0, idx), { label: evt.label, done: true }]
                : [...accSteps, { label: evt.label, done: true }];
            patchAi({ steps: accSteps });
          } else if (evt.type === 'content_delta' && evt.text) {
            if (!thinkEnd) thinkEnd = performance.now();
            accContent += evt.text;
            patchAi({
              text: accContent,
              thinkingSec: Math.max(1, Math.round((thinkEnd - t0) / 1000)),
            });
          } else if (evt.type === 'done') {
            accActions = Array.isArray(evt.actions) ? evt.actions : [];
            if (accActions.length > 0) clearApiCache();
            if (evt.reasoning) accReasoning = evt.reasoning;
          } else if (evt.type === 'error') {
            throw new Error(evt.message || 'AI 助手暂时不可用');
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const chunks = buf.split('\n\n');
          buf = chunks.pop() ?? '';
          for (const c of chunks) {
            for (const ln of c.split('\n')) handleLine(ln.trim());
          }
        }
        if (buf.trim()) {
          for (const ln of buf.split('\n')) handleLine(ln.trim());
        }
      };

      try {
        await runStream();
      } catch (streamErr) {
        // iOS Safari 下 HTTP/2 SSE 长连接偶尔出现 Load failed，若尚未输出正文则自动降级为稳定 JSON 接口
        if (!accContent.trim()) {
          const fallback = await api<{
            reply?: string;
            content?: string;
            text?: string;
            message?: { content?: string };
            actions?: AiToolAction[];
          }>(`/api/ai/conversations/${cid}/messages`, {
            method: 'POST',
            json: { text: promptToSend, mode: 'think' },
          });
          accContent = fallback.reply || fallback.content || fallback.text || fallback.message?.content || '';
          accActions = Array.isArray(fallback.actions) ? fallback.actions : [];
          if (accActions.length > 0) clearApiCache();
          if (!accContent.trim()) throw streamErr;
        }
      }

      const finalSec = Math.max(1, Math.round(((thinkEnd || performance.now()) - t0) / 1000));
      const finalAi: ServiceAiMsg = {
        id: aiId,
        role: 'assistant',
        text: accContent.trim() || '收到啦，还有什么我可以帮您的吗？',
        reasoning: accReasoning,
        thinkingSec: finalSec,
        steps: accSteps,
        actions: accActions,
      };
      const finalMsgs = [...messages, userMsg, finalAi];
      setMessages(finalMsgs);
      persist(finalMsgs, cid);
    } catch (e) {
      const raw = e instanceof Error ? e.message : '';
      const errMsg =
        !raw || /load failed|failed to fetch|network|abort|timeout/i.test(raw)
          ? '网络波动或连接超时，请再试一次。'
          : raw;
      const finalMsgs = [...messages, userMsg, { id: aiId, role: 'assistant' as const, text: errMsg, thinkingSec: 1 }];
      setMessages(finalMsgs);
    } finally {
      setStreamingMsgId(null);
      setBusy(false);
    }
  };

  const onGrabDown = (e: RPointerEvent<HTMLDivElement>) => {
    dragRef.current = { y: e.clientY, t: e.timeStamp, v: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGrabMove = (e: RPointerEvent<HTMLDivElement>) => {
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
    if (sheetDy > 90 || d.v > 0.55) setExpanded(false);
    else setSheetDy(0);
  };

  const dragging = dragRef.current !== null;

  return (
    <>
      {sheetMounted && (
        <button
          type="button"
          className={`gai-scrim${sheetOpen ? ' is-open' : ''}`}
          aria-label="收起助手"
          onClick={() => setExpanded(false)}
        />
      )}
      <section
        className={`gai-dock aie-root${sheetMounted ? ' is-sheet' : ''}${sheetOpen ? ' is-open' : ''}${dragging ? ' is-dragging' : ''}`}
        style={sheetMounted && sheetDy > 0 ? { transform: `translate3d(0, ${sheetDy}px, 0)` } : undefined}
        aria-label={`${meta.name} AI 助手`}
      >
        {sheetMounted && (
          <>
            <div
              className="gai-grab-zone"
              onPointerDown={onGrabDown}
              onPointerMove={onGrabMove}
              onPointerUp={onGrabUp}
              onPointerCancel={onGrabUp}
            >
              <div className="gai-grab" aria-hidden="true" />
              <div className="gai-head">
                <span className="gai-head-title">
                  <Folder size={16} strokeWidth={2.1} />
                  {meta.name}助手
                </span>
                <div className="gai-head-actions">
                  <button
                    type="button"
                    className="gai-head-btn"
                    aria-label="新建会话"
                    disabled={busy}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={startNew}
                  >
                    <SquarePen size={15} strokeWidth={2.1} />
                  </button>
                  <button
                    type="button"
                    className="gai-head-btn"
                    aria-label="收起"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setExpanded(false)}
                  >
                    <ChevronDown size={18} strokeWidth={2.2} />
                  </button>
                </div>
              </div>
            </div>

            <div className="gai-thread" ref={threadRef} aria-live="polite">
              {messages.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="gai-msg-user">
                    {m.photo && <img src={m.photo} alt="已上传图片" className="gai-msg-photo" />}
                    <span>{m.text}</span>
                  </div>
                ) : (
                  <div key={m.id} className="gai-msg-ai">
                    {(streamingMsgId === m.id || m.reasoning || (m.steps && m.steps.length > 0)) && (
                      <AiReasoning
                        streaming={streamingMsgId === m.id && !m.text}
                        seconds={m.thinkingSec ?? 1}
                        reasoningText={m.reasoning}
                        steps={m.steps}
                      />
                    )}
                    {m.text && <AiMarkdown text={m.text} />}
                    {m.actions && m.actions.length > 0 && (
                      <div className="aie-tools">
                        {m.actions.map((act) => (
                          <AiToolCard
                            key={`${act.kind}-${act.title}`}
                            action={act}
                            onNavigate={(to) => {
                              setExpanded(false);
                              nav(to);
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ),
              )}
            </div>
          </>
        )}

        {menu && (
          <div className="gai-menu">
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                cameraInputRef.current?.click();
              }}
            >
              <Camera size={14} strokeWidth={2.1} />
              拍照
            </button>
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                albumInputRef.current?.click();
              }}
            >
              <ImageIcon size={14} strokeWidth={2.1} />
              上传图片
            </button>
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                audioInputRef.current?.click();
              }}
            >
              <AudioLines size={14} strokeWidth={2.1} />
              上传语音
            </button>
            <button type="button" onClick={startNew}>
              <SquarePen size={14} strokeWidth={2.1} />
              新会话
            </button>
            {!sheetMounted && messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMenu(false);
                  setExpanded(true);
                }}
              >
                <Folder size={14} strokeWidth={2.1} />
                展开当前对话 ({Math.ceil(messages.length / 2)})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                nav('/demo/');
              }}
            >
              <Sparkles size={14} strokeWidth={2.1} />
              去澍智管家
            </button>
          </div>
        )}

        {photo && (
          <div className="gai-attach-preview">
            <img src={photo.url} alt="待发送图片预览" />
            <span>已选图片，发送后将结合照片回复</span>
            <button type="button" aria-label="移除图片" onClick={clearPhoto}>
              <X size={14} strokeWidth={2.4} />
            </button>
          </div>
        )}

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            pickPhoto(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
        <input
          ref={albumInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pickPhoto(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/mp4,audio/mpeg,audio/wav,audio/aac,audio/ogg,.m4a,.mp3,.wav,.aac,.ogg"
          hidden
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) void transcribeBlob(f);
          }}
        />

        <form
          className="gai-pill"
          onSubmit={(e) => {
            e.preventDefault();
            void send(draft);
          }}
        >
          {transcribing ? (
            <div className="aie-rec-row">
              <span className="aie-rec-status">
                <Loader2 size={17} strokeWidth={2.2} className="aie-rec-spin" aria-hidden="true" />
                <span>正在转写语音…</span>
              </span>
              <button
                type="button"
                className="aie-rec-circle"
                aria-label="取消转写"
                onClick={() => {
                  asrRef.current?.abort();
                  setTranscribing(false);
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
          ) : recorder.recording ? (
            <div className="aie-rec-row">
              <button
                type="button"
                className="aie-rec-circle"
                aria-label="取消录音"
                onClick={() => {
                  cancelledRef.current = true;
                  recorder.stop();
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
              <div className="aie-rec-wave" aria-hidden="true">
                <span className="aie-rec-bars">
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
                className="aie-rec-confirm"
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
            <>
              <button
                type="button"
                className={`gai-icon-btn${menu ? ' is-open' : ''}`}
                aria-label="更多操作"
                onClick={() => setMenu((v) => !v)}
              >
                <Plus size={20} strokeWidth={2.1} />
              </button>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                placeholder={meta.placeholder}
                enterKeyHint="send"
                autoComplete="off"
                disabled={busy}
                onFocus={() => {
                  setMenu(false);
                  if (messages.length > 0) setExpanded(true);
                }}
                onChange={(e) => setDraft(e.target.value)}
              />
              {draft.trim() || photo ? (
                <button type="submit" className="gai-send" aria-label="发送" disabled={busy}>
                  <ArrowUp size={18} strokeWidth={2.4} />
                </button>
              ) : (
                <button
                  type="button"
                  className="gai-icon-btn"
                  aria-label={mic ? '语音输入' : '选择录音'}
                  disabled={busy}
                  onClick={async () => {
                    setMenu(false);
                    if (!mic) {
                      audioInputRef.current?.click();
                      return;
                    }
                    cancelledRef.current = false;
                    try {
                      await recorder.start();
                    } catch {
                      // 权限拒绝静默忽略
                    }
                  }}
                >
                  <Mic size={20} strokeWidth={1.9} />
                </button>
              )}
            </>
          )}
        </form>
      </section>
    </>
  );
}
