import {
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Ellipsis,
  ExternalLink,
  Image as ImageIcon,
  Link,
  Loader2,
  Menu,
  MessageCircle,
  Paperclip,
  Plus,
  RotateCcw,
  SquarePen,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, type RefObject, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, clearApiCache, tokenStore } from '../api/client';
import { Emoji, PhotoPicker, type PhotoPickerState, SourceBadge, usePhotoPicker } from '../components';
import {
  BUTLER_HANDOFF_EVENT,
  type ButlerHandoff,
  clearButlerHandoff,
  peekButlerHandoff,
  type SourceMeta,
} from '../lib/link-bus';
import { canRecord, useRecorder } from '../services/companion/voice';
import { getInbox } from '../services/inbox/api';
import {
  dayWord,
  getMyCoupons,
  getMyVisits,
  getOrders,
  type MyCoupon,
  type MyVisits,
  OPEN,
  type Order,
  ticketOpen,
} from '../services/shops/api';
import {
  BUTLER_SESSION_EVENT,
  type ButlerSessionAction,
  consumePendingButlerSession,
  getButlerSession,
  setActiveButlerSessionId,
} from '../shell/drawer/butler-sessions';
import { useDrawer } from '../shell/drawer/Drawer';
import {
  AiConfirmationCard,
  AiMarkdown,
  AiMessageActions,
  AiModelSelector,
  AiReasoning,
  AiSources,
  type AiToolAction,
  AiToolCard,
  type ButlerModelMode,
} from './ai-elements/AiElements';
import { type DemoTicket, demoApi } from './api';
import { useHome } from './DemoApp';
import { FeedbackSheet } from './Feedback';
import { GREET, type OptionCard, REPAIR_DRAFT, type Reply, replyFor, SUGGESTIONS } from './script';
import { BUTLER, greeting, menuShows, shortTime, TONE, useToast } from './ui';

type Msg =
  | { id: number; role: 'me'; text: string; photo?: string }
  | {
      id: number;
      role: 'ai';
      reply: Reply;
      shown: number;
      done: boolean;
      actions?: AiToolAction[];
      thinkingSec?: number;
      reasoningText?: string;
      reasoningSteps?: { label: string; done: boolean }[];
      reasoningStreaming?: boolean;
      showReasoning?: boolean;
    }
  | { id: number; role: 'confirm'; state: 'ask' | 'sending' | 'sent' | 'cancelled' }
  | { id: number; role: 'ticket'; ticket: DemoTicket }
  | { id: number; role: 'error'; text: string };

let seq = 0;
const nextId = () => {
  seq += 1;
  return seq;
};

/** 打字机速度：每 16ms 出几个字 */
const CHARS_PER_TICK = 2;
const THINK_MS = 650;

export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [modelMode, setModelMode] = useState<ButlerModelMode>('think');
  const drawer = useDrawer();
  const [plus, setPlus] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const [bad, setBad] = useState<{ question: string; answer: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);
  const prevCount = useRef(0);
  const convIdRef = useRef<number | null>(null);
  const toast = useToast();
  const { home, reload } = useHome();
  const [unread, setUnread] = useState(0);
  /** 报修照片（A3-22）：对话里发的照片马上开始传，确认卡片上还能再拍、删 */
  const repairPhotos = usePhotoPicker(6);
  /** 输入框：点首页的管家形象时让它聚焦，键盘起来直接说 */
  const input = useRef<HTMLInputElement>(null);
  /** 有要办的事（未读通知、报修在处理、快递待取）时菜单按钮上带个点，事情在抽屉「通知」里 */
  const todo = unread > 0 || (!!home && (home.open_tickets > 0 || home.parcels.length > 0));

  useEffect(() => {
    const refreshUnread = () => {
      getInbox()
        .then((r) => setUnread(r.unread))
        .catch(() => undefined);
    };
    refreshUnread();
    const onFocus = () => refreshUnread();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const patch = (id: number, fn: (m: Msg) => Msg) => setMsgs((list) => list.map((m) => (m.id === id ? fn(m) : m)));

  // 新消息平滑滚底；流式打字与软键盘高度变化时即时贴底，避免 16ms 重启 smooth 造成抖动；用户上翻阅读时不抢滚
  useEffect(() => {
    const el = scroller.current;
    if (!el || msgs.length === 0) {
      prevCount.current = msgs.length;
      return;
    }
    const added = msgs.length > prevCount.current;
    prevCount.current = msgs.length;
    if (!stickBottom.current && !added) return;
    if (added) {
      stickBottom.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [msgs]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onViewport = () => {
      const el = scroller.current;
      if (el && stickBottom.current && prevCount.current > 0) {
        el.scrollTop = el.scrollHeight;
      }
    };
    vv.addEventListener('resize', onViewport);
    return () => vv.removeEventListener('resize', onViewport);
  }, []);

  const speak = (reply: Reply) => {
    const id = nextId();
    setMsgs((list) => [...list, { id, role: 'ai', reply, shown: 0, done: false }]);
    window.setTimeout(() => {
      const timer = window.setInterval(() => {
        setMsgs((list) =>
          list.map((m) => {
            if (m.id !== id || m.role !== 'ai') return m;
            const shown = Math.min(m.shown + CHARS_PER_TICK, m.reply.text.length);
            if (shown >= m.reply.text.length) window.clearInterval(timer);
            return { ...m, shown, done: shown >= m.reply.text.length };
          }),
        );
      }, 16);
    }, THINK_MS);
  };

  const resetChat = () => {
    convIdRef.current = null;
    setActiveButlerSessionId(null);
    setMsgs([]);
    repairPhotos.clear();
  };

  const loadConversation = async (id: number) => {
    try {
      const detail = await getButlerSession(id);
      convIdRef.current = detail.conversation.id;
      setActiveButlerSessionId(detail.conversation.id);
      repairPhotos.clear();
      const loaded: Msg[] = detail.messages.map((m) =>
        m.role === 'user'
          ? { id: nextId(), role: 'me', text: m.content }
          : { id: nextId(), role: 'ai', reply: { text: m.content }, shown: m.content.length, done: true },
      );
      setMsgs(loaded);
    } catch (e) {
      toast(e instanceof Error ? e.message : '加载历史对话失败');
    }
  };

  const sessionHandlersRef = useRef({ resetChat, loadConversation });
  sessionHandlersRef.current = { resetChat, loadConversation };

  useEffect(() => {
    const handle = (action: ButlerSessionAction) => {
      if (action.type === 'new') {
        sessionHandlersRef.current.resetChat();
        window.setTimeout(() => input.current?.focus(), 120);
      } else if (action.type === 'open') {
        void sessionHandlersRef.current.loadConversation(action.id);
      } else if (action.type === 'deleted' && convIdRef.current === action.id) {
        sessionHandlersRef.current.resetChat();
      }
    };
    const pending = consumePendingButlerSession();
    if (pending) handle(pending);
    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<ButlerSessionAction>).detail;
      if (detail) {
        consumePendingButlerSession();
        handle(detail);
      }
    };
    window.addEventListener(BUTLER_SESSION_EVENT, onEvent);
    return () => window.removeEventListener(BUTLER_SESSION_EVENT, onEvent);
  }, []);

  const askRealAi = async (words: string) => {
    const id = nextId();
    const wantThink = modelMode === 'think';
    const t0 = performance.now();
    setMsgs((list) => [
      ...list,
      {
        id,
        role: 'ai',
        reply: { text: '' },
        shown: 0,
        done: false,
        showReasoning: wantThink,
        reasoningStreaming: true,
        thinkingSec: 0,
        reasoningText: '',
        reasoningSteps: [],
      },
    ]);
    try {
      let cid = convIdRef.current;
      if (!cid) {
        const created = await api<{ id: number }>('/api/ai/conversations', {
          method: 'POST',
          json: { title: words.slice(0, 20) || '新会话' },
        });
        cid = created.id;
        convIdRef.current = cid;
        setActiveButlerSessionId(cid);
      }

      const token = tokenStore.get();
      const resp = await fetch(`/api/ai/conversations/${cid}/messages/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ text: words, mode: modelMode }),
        signal: AbortSignal.timeout(100_000),
      });

      if (!resp.ok || !resp.body) {
        const detail = await resp.text().catch(() => '');
        throw new ApiError(resp.status, detail || 'AI 服务暂时不可用，请稍后再试');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let accContent = '';
      let accReasoning = '';
      let thinkEndedAt = 0;

      const handleEvent = (raw: string) => {
        if (!raw.startsWith('data:')) return;
        const payloadStr = raw.slice(5).trim();
        if (!payloadStr || payloadStr === '[DONE]') return;
        let evt: {
          type?: string;
          text?: string;
          label?: string;
          name?: string;
          message?: string;
          actions?: AiToolAction[];
          reasoning?: string;
          elapsed_ms?: number;
        };
        try {
          evt = JSON.parse(payloadStr);
        } catch {
          return;
        }

        if (evt.type === 'reasoning_delta' && evt.text) {
          accReasoning += evt.text;
          patch(id, (m) =>
            m.role === 'ai' ? { ...m, showReasoning: true, reasoningStreaming: true, reasoningText: accReasoning } : m,
          );
        } else if (evt.type === 'tool_start' && evt.label) {
          const lbl = evt.label;
          patch(id, (m) =>
            m.role === 'ai'
              ? {
                  ...m,
                  showReasoning: true,
                  reasoningStreaming: true,
                  reasoningSteps: [...(m.reasoningSteps ?? []), { label: lbl, done: false }],
                }
              : m,
          );
        } else if (evt.type === 'tool_done' && evt.label) {
          const lbl = evt.label;
          patch(id, (m) => {
            if (m.role !== 'ai') return m;
            const prev = [...(m.reasoningSteps ?? [])];
            const lastIdx = prev.length - 1;
            if (lastIdx >= 0 && !prev[lastIdx].done) {
              prev[lastIdx] = { label: lbl, done: true };
            } else {
              prev.push({ label: lbl, done: true });
            }
            return { ...m, showReasoning: true, reasoningSteps: prev };
          });
        } else if (evt.type === 'content_delta' && evt.text) {
          if (!thinkEndedAt) thinkEndedAt = performance.now();
          accContent += evt.text;
          const thinkSec = Math.max(1, Math.round((thinkEndedAt - t0) / 1000));
          patch(id, (m) =>
            m.role === 'ai'
              ? {
                  ...m,
                  reply: { text: accContent },
                  shown: accContent.length,
                  reasoningStreaming: false,
                  thinkingSec: thinkSec,
                }
              : m,
          );
        } else if (evt.type === 'done') {
          const actions = Array.isArray(evt.actions) ? evt.actions : [];
          if (actions.length > 0) clearApiCache();
          const finalSec = Math.max(1, Math.round(((thinkEndedAt || performance.now()) - t0) / 1000));
          const finalReasoning = evt.reasoning || accReasoning;
          const finalContent = accContent.trim() || '我收到啦，可以再多跟我说说你的需求。';
          patch(id, (m) =>
            m.role === 'ai'
              ? {
                  ...m,
                  reply: { text: finalContent },
                  shown: finalContent.length,
                  done: true,
                  actions,
                  reasoningStreaming: false,
                  reasoningText: finalReasoning,
                  thinkingSec: finalSec,
                  showReasoning: wantThink || Boolean(finalReasoning) || Boolean(m.reasoningSteps?.length),
                }
              : m,
          );
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'AI 服务暂时不可用，请重试');
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';
        for (const chunk of parts) {
          for (const line of chunk.split('\n')) {
            handleEvent(line.trim());
          }
        }
      }
      if (buf.trim()) {
        for (const line of buf.split('\n')) {
          handleEvent(line.trim());
        }
      }
      // 兜底确保流结束时 done = true
      patch(id, (m) =>
        m.role === 'ai' && !m.done
          ? {
              ...m,
              reply: { text: accContent.trim() || '我收到啦，可以再多跟我说说你的需求。' },
              shown: (accContent.trim() || '我收到啦，可以再多跟我说说你的需求。').length,
              done: true,
              reasoningStreaming: false,
              thinkingSec: Math.max(1, Math.round((performance.now() - t0) / 1000)),
            }
          : m,
      );
    } catch (e) {
      const msg =
        e instanceof ApiError && e.status === 401
          ? '请先登录居民账号，我就能陪你随时聊天办事啦。'
          : e instanceof Error && e.message
            ? e.message
            : 'AI 管家暂时有点忙，请稍后再试一下。';
      const sec = Math.max(1, Math.round((performance.now() - t0) / 1000));
      patch(id, (m) =>
        m.role === 'ai'
          ? {
              ...m,
              reply: { text: msg },
              thinkingSec: sec,
              reasoningStreaming: false,
              shown: msg.length,
              done: true,
            }
          : m,
      );
    }
  };

  const send = (text: string, photo?: Attached) => {
    const words = text.trim() || (photo ? '卫生间吊顶在滴水，怎么办' : '');
    if (!words) return;
    setMsgs((list) => [...list, { id: nextId(), role: 'me', text: words, photo: photo?.url }]);
    if (photo) repairPhotos.add([photo.file]).catch((e) => toast(e instanceof Error ? e.message : String(e)));
    const preset = replyFor(words, !!photo);
    if (photo || preset.cards?.length) {
      speak(preset);
    } else {
      void askRealAi(words);
    }
  };

  const onCard = (card: OptionCard) => {
    if (card.action === 'toast') {
      toast(card.toast ?? '演示版还没接入');
      return;
    }
    setMsgs((list) => [...list, { id: nextId(), role: 'confirm', state: 'ask' }]);
  };

  const confirm = async (id: number) => {
    if (repairPhotos.busy) {
      toast('照片还在上传，传完再提交');
      return;
    }
    if (repairPhotos.failed) {
      toast('有照片没传上去，点那张重传，或者删掉');
      return;
    }
    patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'sending' } : m));
    try {
      const ticket = await demoApi.newTicket({ ...REPAIR_DRAFT, photos: repairPhotos.ids });
      repairPhotos.clear();
      patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'sent' } : m));
      setMsgs((list) => [...list, { id: nextId(), role: 'ticket', ticket }]);
      reload();
    } catch (e) {
      patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'ask' } : m));
      const text = e instanceof ApiError ? e.message : String(e);
      setMsgs((list) => [...list, { id: nextId(), role: 'error', text: `报修没有提交成功：${text}` }]);
    }
  };

  /** 点首页的问候卡片：管家先打招呼，输入框聚焦，直接开始问答。
   *  在同一次点击里聚焦（iOS 只在用户点击当下才肯弹键盘） */
  const start = () => {
    flushSync(() => speak(GREET));
    input.current?.focus();
  };

  const cancel = (id: number) => patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'cancelled' } : m));

  return (
    <div className="dm-page aie-root">
      <div className="dm-edge" />
      <div className="dm-top">
        <button className="dm-cb dm-glass" aria-label="菜单" onClick={drawer.open}>
          <Menu size={22} strokeWidth={1.7} />
          {todo && <span className="dm-cb-dot" />}
        </button>
        {msgs.length === 0 ? (
          // 首页顶上：哪个社区、哪一户
          <div className="dm-where">
            <b>汉阳澍社区</b>
            {home ? <small>{home.name}家</small> : <i className="sk" style={{ width: 56, height: 11, marginTop: 4 }} />}
          </div>
        ) : (
          <AiModelSelector mode={modelMode} onChange={setModelMode} />
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="dm-cb dm-glass"
            aria-label="新建对话"
            title="新建对话"
            onClick={() => {
              resetChat();
              toast('已开启新对话');
              window.setTimeout(() => input.current?.focus(), 60);
            }}
          >
            <SquarePen size={19} strokeWidth={1.85} />
          </button>
          <button className="dm-cb dm-glass" aria-label="更多" onClick={() => setMore((v) => !v)}>
            <Ellipsis size={22} strokeWidth={1.7} />
          </button>
        </div>
      </div>
      <MoreMenu
        open={more}
        close={() => setMore(false)}
        restart={() => {
          resetChat();
          setMore(false);
        }}
      />

      <div
        className="dm-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
        }}
      >
        {msgs.length === 0 ? (
          <Welcome onStart={start} />
        ) : (
          <div className="dm-msgs">
            {msgs.map((m) => (
              <Message
                key={m.id}
                m={m}
                onCard={onCard}
                photos={repairPhotos}
                onConfirm={confirm}
                onCancel={cancel}
                onShare={(text) => setShare(text)}
                onBad={(answer) => setBad({ question: questionBefore(msgs, m.id), answer })}
                onRetry={
                  m.role === 'ai'
                    ? () => {
                        const q = questionBefore(msgs, m.id);
                        if (q) void askRealAi(q);
                      }
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </div>

      <Composer plus={plus} setPlus={setPlus} onSend={send} inputRef={input} />
      {share !== null && <ShareSheet text={share} close={() => setShare(null)} />}
      {bad && <FeedbackSheet question={bad.question} answer={bad.answer} onClose={() => setBad(null)} />}
    </div>
  );
}

/** 一条回答回的是哪句话：它前面最近的一条居民消息 */
function questionBefore(msgs: Msg[], id: number): string {
  const i = msgs.findIndex((m) => m.id === id);
  for (let j = i - 1; j >= 0; j -= 1) {
    const m = msgs[j];
    if (m.role === 'me') return m.text;
  }
  return '';
}

/* ---------------- 首页（空对话） ---------------- */

/**
 * 首页（D-139、D-141、D-143）：像豆包一样干净——顶上是哪个社区、哪一户，中间只有管家和一句问候，点管家先打招呼、输入框聚焦；
 * 输入框和对话里是同一个（快捷按钮 + 相机 / 输入 / 语音 / ＋），一直在底部。
 * 快递、报修、相册、通知在侧边栏和对话里问，服务入口在底部「服务」，首页不摆卡片。
 */
function Welcome({ onStart }: { onStart: () => void }) {
  const { home } = useHome();
  return (
    <div className="dm-welcome">
      <button className="dm-bot" aria-label="和澍智管家聊聊" onClick={onStart}>
        <img src={BUTLER} alt="" draggable={false} />
      </button>
      {home ? (
        <h1 className="dm-hi">
          {greeting()}，{home.name}
        </h1>
      ) : (
        // 名字还没读回来：和首屏骨架同一个位置、同样大小，读回来原地换成内容
        <i className="sk dm-hi-sk" role="status" aria-label="加载中" />
      )}
      <p className="dm-hi-sub">有什么我能帮你的吗？</p>
    </div>
  );
}

/** 对话里输入框上方的快捷说法：横着滑，点了直接问；运营后台没下发的服务不出（菜单还没读回来、读失败时也先不出） */
function QuickChips({ onSend }: { onSend: (text: string) => void }) {
  const { menu } = useHome();
  const chips = SUGGESTIONS.filter((q) => menuShows(menu, q.service));
  if (chips.length === 0) return null;
  return (
    <div className="dm-chips">
      {chips.map((q) => (
        <button key={q.label} className="dm-chip" onClick={() => onSend(q.text)}>
          <Emoji e={q.emoji} size={17} />
          {q.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- 消息 ---------------- */

function Message({
  m,
  onCard,
  photos,
  onConfirm,
  onCancel,
  onShare,
  onBad,
  onRetry,
}: {
  m: Msg;
  onCard: (c: OptionCard) => void;
  photos: PhotoPickerState;
  onConfirm: (id: number) => void;
  onCancel: (id: number) => void;
  onShare: (text: string) => void;
  /** 点「回答不对」：传这条回答，Chat 找出它回的是哪句话 */
  onBad: (answer: string) => void;
  onRetry?: () => void;
}) {
  const toast = useToast();
  const nav = useNavigate();
  const { home } = useHome();
  const [liked, setLiked] = useState(false);

  if (m.role === 'me')
    return (
      <div className="dm-me">
        {m.photo && <img src={m.photo} alt="" />}
        <div className="dm-bub">{m.text}</div>
      </div>
    );

  if (m.role === 'error') return <div className="dm-ai dm-err">{m.text}</div>;

  if (m.role === 'confirm')
    return (
      <div className="dm-ai">
        <p>我帮你把报修内容整理好了，你看一下对不对：</p>
        <AiConfirmationCard
          title="报修工单确认"
          statusLabel="需人工确认"
          state={m.state}
          approveText="确认报修"
          rejectText="先不报"
          onApprove={() => onConfirm(m.id)}
          onReject={() => onCancel(m.id)}
          rows={[
            { label: '报修位置', value: home?.house || '当前住宅' },
            { label: '问题', value: REPAIR_DRAFT.title },
            { label: '分类', value: REPAIR_DRAFT.category },
            { label: '紧急程度', value: '紧急 · 2 小时内处理' },
            { label: '说明', value: REPAIR_DRAFT.description },
          ]}
          extra={
            (m.state === 'ask' || m.state === 'sending') && (
              <div className="dm-confirm-photos" style={{ marginTop: 12 }}>
                <span>照片（选填）</span>
                <PhotoPicker picker={photos} hint="拍清楚漏水的地方，师傅好带工具，最多 6 张" />
              </div>
            )
          }
        />
      </div>
    );

  if (m.role === 'ticket')
    return (
      <div className="dm-ai">
        <p>
          已经报给物业了，工单号 <b>{m.ticket.no}</b>，物业会在 <b>{shortTime(m.ticket.due_at)}</b>{' '}
          前处理。师傅接单后我会告诉你。
        </p>
        <div className="dm-card dm-tk-mini">
          <div className="dm-tk-h">
            <span className="dm-st o">待派单</span>
            <span className="dm-mute">{m.ticket.no}</span>
          </div>
          <b>{m.ticket.title}</b>
          {m.ticket.events[0]?.photos.length > 0 && (
            <div className="dm-tk-photos">
              {m.ticket.events[0].photos.map((p) => (
                <img key={p.id} src={p.thumb} alt="报修照片" />
              ))}
            </div>
          )}
          <button className="dm-btn dm-btn-l dm-full" onClick={() => nav('/demo/tickets')}>
            看进度
          </button>
        </div>
      </div>
    );

  const { reply, shown, done } = m;
  const thinking = shown === 0 && !done;
  const isReasoningLive = Boolean(m.reasoningStreaming) || thinking;
  const showReasoningBlock = Boolean(m.showReasoning) || isReasoningLive;
  const sources = [
    ...(m.actions?.map((a) => ({ label: a.title, tag: a.badge, to: a.to })) ?? []),
    ...(reply.link ? [{ label: reply.link.title, tag: '服务直达', to: reply.link.to }] : []),
    ...(m.actions?.length || reply.link
      ? []
      : [
          { label: '汉阳澍物业服务中心', tag: '物业', to: '/demo/tickets' },
          { label: '社区生活服务目录', tag: '服务', to: '/demo/svc' },
        ]),
  ];
  return (
    <div className="dm-ai">
      {showReasoningBlock && (
        <AiReasoning
          streaming={isReasoningLive}
          seconds={m.thinkingSec ?? 1}
          reasoningText={m.reasoningText}
          steps={m.reasoningSteps}
        />
      )}
      {!thinking && <AiMarkdown text={reply.text.slice(0, shown)} />}
      {done && reply.album && <AlbumCard />}
      {done && reply.parcels && <ParcelsCard />}
      {done && reply.shops && <ShopsCard />}
      {done && reply.elder && <ElderCareCard />}
      {done && reply.link && <LinkCard link={reply.link} />}
      {done && m.actions && m.actions.length > 0 && (
        <div className="aie-tools">
          {m.actions.map((act) => (
            <AiToolCard key={`${act.kind}-${act.title}`} action={act} onNavigate={(to) => nav(to)} />
          ))}
        </div>
      )}
      {done && reply.cards && (
        <div className="dm-opts">
          {reply.cards.map((c) => (
            <div key={c.title} className="dm-opt">
              <div className="dm-opt-k">
                <em>{c.tag}</em>
                {c.meta}
              </div>
              <b>{c.title}</b>
              <small>{c.desc}</small>
              <div className="dm-opt-go">
                <span>{c.price}</span>
                <button className={`dm-btn dm-btn-s${c.primary ? '' : ' dm-btn-l'}`} onClick={() => onCard(c)}>
                  {c.button}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {done && <AiSources sources={sources} onNavigate={(to) => nav(to)} />}
      {done && (
        <AiMessageActions
          text={reply.text}
          liked={liked}
          onToggleLike={() => setLiked((v) => !v)}
          onBad={() => onBad(reply.text)}
          onShare={() => onShare(reply.text.replaceAll('**', ''))}
          onRetry={onRetry}
          onCopied={(ok) => toast(ok ? '已复制' : '这个浏览器不让复制')}
        />
      )}
    </div>
  );
}

/** 家庭相册卡片：最近 6 张（真实数据，dev_demo 的 home 接口），点哪里都进相册时间线 */
function AlbumCard() {
  const { home } = useHome();
  const nav = useNavigate();
  if (!home) return null;
  const { photos, members, recent } = home.album;
  const shared = members.length > 1 ? `${members.join('、')}共享` : '家人绑定这套房后也能看到';
  return (
    <div className="dm-card dm-album">
      <div className="dm-album-h">
        <Emoji e="🖼️" size={18} tile={34} color={TONE.pink} />
        <span className="dm-tx">
          <b>家庭相册 · {photos} 张</b>
          <small>{shared}</small>
        </span>
      </div>
      {recent.length > 0 ? (
        <button className="dm-album-grid" onClick={() => nav('/s/album/')} aria-label="打开家庭相册">
          {recent.map((p) => (
            <img key={p.id} src={p.thumb} alt="" loading="lazy" />
          ))}
        </button>
      ) : (
        <p className="dm-mute">还没有照片，打开相册就能从手机里挑照片传上来。</p>
      )}
      <div className="dm-two">
        <button className="dm-btn dm-btn-l" onClick={() => nav('/s/album/')}>
          打开家庭相册
        </button>
        <button className="dm-btn dm-btn-l" onClick={() => nav('/s/album/collections')}>
          家庭共享相册
        </button>
      </div>
    </div>
  );
}

interface ElderBriefItem {
  resident_id: number;
  name: string;
  checked_in_today?: boolean;
  checked_at?: string | null;
}

/** 家庭守护卡片（FE-45）：展示已绑定长辈今日签到动态，一键跳家庭守护工作台与家庭私档急救卡 */
function ElderCareCard() {
  const nav = useNavigate();
  const [items, setItems] = useState<ElderBriefItem[] | null>(null);
  useEffect(() => {
    api<{ items?: ElderBriefItem[] }>('/api/resident/family/checkins')
      .then((res) => setItems(res.items ?? []))
      .catch(() => setItems([]));
  }, []);
  return (
    <div className="dm-card dm-album">
      <div className="dm-album-h">
        <Emoji e="💗" size={18} tile={34} color={TONE.red} />
        <span className="dm-tx">
          <b>家庭守护 · 长辈报平安</b>
          <small>
            {items === null
              ? '正在读取家里长辈今日签到…'
              : items.length > 0
                ? `已关联 ${items.length} 位长辈 · 院内守护开启中`
                : '绑定长辈账号后可每日看报平安与申请上门核实'}
          </small>
        </span>
      </div>
      {items?.map((el) => (
        <div key={el.resident_id} className="dm-pk">
          <span>{el.name}</span>
          <b>{el.checked_in_today || el.checked_at ? '今日已报平安' : '今日待签到'}</b>
        </div>
      ))}
      <div className="dm-two">
        <button className="dm-btn dm-btn-l" onClick={() => nav('/demo/elder/family')}>
          打开家庭守护
        </button>
        <button className="dm-btn dm-btn-l" onClick={() => nav('/s/vault/')}>
          家庭私档急救卡
        </button>
      </div>
    </div>
  );
}

/** 本户待取快递卡片：取件码（真实数据，dev_demo 的 home 接口），点开进快递页 */
function ParcelsCard() {
  const { home } = useHome();
  const nav = useNavigate();
  if (!home) return null;
  return (
    <div className="dm-card dm-album">
      <div className="dm-album-h">
        <Emoji e="📦" size={18} tile={34} color={TONE.brown} />
        <span className="dm-tx">
          <b>{home.parcels.length ? `${home.parcels.length} 件待取` : '没有待取的快递'}</b>
          <small>社区驿站</small>
        </span>
      </div>
      {home.parcels.map((p) => (
        <div key={p.pickup_code} className="dm-pk">
          <span>{p.carrier}</span>
          <b>{p.pickup_code}</b>
        </div>
      ))}
      <button className="dm-btn dm-btn-l dm-full" onClick={() => nav('/demo/parcels')}>
        看全部快递
      </button>
    </div>
  );
}

/** 周边好店卡片（D-229）：进行中的订单、今天还在排的号、最近一个预约、能用的券（真实数据，周边好店的接口），点开进周边好店 */
function ShopsCard() {
  const nav = useNavigate();
  const [data, setData] = useState<{ orders: Order[]; visits: MyVisits; coupons: MyCoupon[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([getOrders(), getMyVisits(), getMyCoupons()]).then(
      ([orders, visits, coupons]) => setData({ orders, visits, coupons }),
      (e: Error) => setError(e.message),
    );
  }, []);
  const open = data?.orders.filter((o) => OPEN.includes(o.status)) ?? [];
  const tickets = data?.visits.tickets.filter(ticketOpen) ?? [];
  const next = data?.visits.upcoming.find((b) => b.status === 'booked');
  const usable = data?.coupons.filter((c) => c.state === 'usable').length ?? 0;
  const nothing = data && !open.length && !tickets.length && !next;
  return (
    <div className="dm-card dm-album">
      <div className="dm-album-h">
        <Emoji e="🏪" size={18} tile={34} color={TONE.orange} />
        <span className="dm-tx">
          <b>周边好店</b>
          <small>
            {error
              ? `没读出来：${error}`
              : !data
                ? '正在看你的订单和预约…'
                : usable
                  ? `${usable} 张券能用，下单时自动用`
                  : '社区周边入驻的店'}
          </small>
        </span>
      </div>
      {open.map((o) => (
        <button key={`o${o.id}`} className="dm-pk dm-pk-go" onClick={() => nav(`/s/shops/orders/${o.id}`)}>
          <span>
            {o.store.name} · {o.status_name}
          </span>
          <b>{o.no}</b>
        </button>
      ))}
      {tickets.map((t) => (
        <button key={`t${t.id}`} className="dm-pk dm-pk-go" onClick={() => nav('/s/shops/bookings')}>
          <span>
            {t.store.name} · {t.status === 'called' ? '叫到你了' : `前面 ${t.ahead} 位`}
          </span>
          <b>{t.no} 号</b>
        </button>
      ))}
      {next && (
        <button className="dm-pk dm-pk-go" onClick={() => nav('/s/shops/bookings')}>
          <span>{next.store.name} · 预约</span>
          <b>
            {dayWord(next.day)} {next.slot}
          </b>
        </button>
      )}
      {nothing && <p className="dm-pk-none">现在没有进行中的订单、排号和预约</p>}
      <button className="dm-btn dm-btn-l dm-full" onClick={() => nav('/s/shops/')}>
        去周边好店
      </button>
    </div>
  );
}

/** 入口卡片：惠民政策、生活助手 */
function LinkCard({ link }: { link: NonNullable<Reply['link']> }) {
  const nav = useNavigate();
  return (
    <button className="dm-card dm-link" onClick={() => nav(link.to)}>
      <Emoji e={link.icon === 'policy' ? '🧧' : '🧹'} size={18} tile={34} color={TONE[link.tone]} />
      <span className="dm-tx">
        <b>{link.title}</b>
        <small>{link.sub}</small>
      </span>
      <ChevronRight size={18} className="dm-chev" />
    </button>
  );
}

/* ---------------- 输入区与 ＋ 弹层 ---------------- */

/** 输入框上带的一张照片：原文件（发出去后传到报修照片）和本地预览 */
interface Attached {
  file: File;
  url: string;
}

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

function Composer({
  plus,
  setPlus,
  onSend,
  inputRef,
}: {
  plus: boolean;
  setPlus: (v: boolean) => void;
  onSend: (text: string, photo?: Attached) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Attached>();
  const [handoffSource, setHandoffSource] = useState<SourceMeta | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [mic] = useState(() => window.isSecureContext && canRecord());
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const asrRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);
  const aliveRef = useRef(true);
  const toast = useToast();

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      asrRef.current?.abort();
    };
  }, []);

  const transcribeBlob = async (file: Blob & { name?: string }) => {
    if (!aliveRef.current) return;
    const type = voiceMime(file);
    if (!file.size || file.size > 5 * 1024 * 1024 || !type) {
      toast('请录制或选择 5 MB 以内的语音');
      return;
    }
    const ext = Object.keys(VOICE_FORMATS).find((k) => VOICE_FORMATS[k] === type) ?? 'wav';
    const data = new FormData();
    data.append('file', new Blob([file], { type }), `butler-voice.${ext}`);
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
      if (!aliveRef.current) return;
      const heard = typeof res.text === 'string' ? res.text.trim().replace(/\s+/g, ' ') : '';
      if (!heard) {
        toast('没有识别到说话内容，请再试一次');
        return;
      }
      setText((prev) => [prev.trim(), heard].filter(Boolean).join(' '));
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } catch (e) {
      if (aliveRef.current) {
        toast(e instanceof ApiError && e.status === 503 ? '语音识别服务暂不可用' : '语音转写失败，请重试');
      }
    } finally {
      window.clearTimeout(timer);
      if (aliveRef.current) setTranscribing(false);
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
    (msg) => {
      if (aliveRef.current) toast(msg || '无法打开麦克风，请检查权限');
    },
  );

  useEffect(() => {
    const apply = (payload: ButlerHandoff | null) => {
      if (!payload) return;
      setText(payload.prompt);
      setHandoffSource(payload.source);
      clearButlerHandoff();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    };
    apply(peekButlerHandoff());
    const onHandoff = (e: Event) => apply((e as CustomEvent<ButlerHandoff>).detail);
    window.addEventListener(BUTLER_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(BUTLER_HANDOFF_EVENT, onHandoff);
  }, [inputRef]);
  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) setPhoto({ file: f, url: URL.createObjectURL(f) });
    setPlus(false);
  };
  const submit = () => {
    if (!text.trim() && !photo) return;
    onSend(text, photo);
    setText('');
    setPhoto(undefined);
    setHandoffSource(null);
  };

  const items: { icon: ReactNode; label: string; act: () => void; sub?: string }[] = [
    { icon: <Camera size={22} />, label: '相机', act: () => camera.current?.click() },
    { icon: <ImageIcon size={22} />, label: '照片', act: () => album.current?.click() },
    { icon: <Paperclip size={22} />, label: '文件', act: () => toast('演示版：发文件还没接入') },
  ];

  return (
    <>
      <button aria-label="关闭" className={`dm-scrim${plus ? ' on' : ''}`} onClick={() => setPlus(false)} />
      <div className={`dm-pop${plus ? ' on' : ''}`} inert={!plus}>
        {items.map((it) => (
          <button key={it.label} className="dm-pi" onClick={it.act}>
            <span className="dm-pi-c">{it.icon}</span>
            {it.label}
          </button>
        ))}
        <div className="dm-psep" />
        <button className="dm-pi" onClick={() => toast('演示版：替家人办还没接入')}>
          <span className="dm-pi-c">
            <Users size={22} />
          </span>
          替家人办<span className="dm-pi-sub">妈妈 ›</span>
        </button>
      </div>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => pick(e.target.files)}
      />
      <input ref={album} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files)} />
      <input
        ref={audioInput}
        type="file"
        accept="audio/mp4,audio/mpeg,audio/wav,audio/aac,audio/ogg,.m4a,.mp3,.wav,.aac,.ogg"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void transcribeBlob(f);
        }}
      />

      <div className="dm-dock">
        {handoffSource && (
          <div className="src-handoff-bar">
            <div className="src-handoff-left">
              <SourceBadge {...handoffSource} />
              <span>已为你带入上下文，可直接发送或修改</span>
            </div>
            <button
              type="button"
              className="src-handoff-x"
              aria-label="关闭来源提示"
              onClick={() => setHandoffSource(null)}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {!photo && !handoffSource && <QuickChips onSend={onSend} />}
        {photo && (
          <div className="dm-attach">
            <img src={photo.url} alt="" />
            <button aria-label="去掉照片" onClick={() => setPhoto(undefined)}>
              <X size={14} />
            </button>
          </div>
        )}
        <div className={`dm-inp${recorder.recording ? ' is-rec' : ''}${transcribing ? ' is-transcribing' : ''}`}>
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
              <button className="dm-ib" aria-label="拍照" onClick={() => camera.current?.click()}>
                <Camera size={24} strokeWidth={1.8} />
              </button>
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                placeholder={photo ? '说说照片里的问题' : '发消息或按住说话…'}
                enterKeyHint="send"
              />
              {text.trim() || photo ? (
                <button className="dm-voice" aria-label="发送" onClick={submit}>
                  <ArrowUp size={20} strokeWidth={2.2} />
                </button>
              ) : (
                <>
                  <button
                    className="dm-ib dm-ring"
                    aria-label={mic ? '语音输入' : '选择语音录音'}
                    onClick={async () => {
                      setPlus(false);
                      if (!mic) {
                        audioInput.current?.click();
                        return;
                      }
                      cancelledRef.current = false;
                      try {
                        await recorder.start();
                      } catch {
                        toast('无法打开麦克风，请检查权限');
                      }
                    }}
                  >
                    <AudioLines size={17} strokeWidth={2.2} />
                  </button>
                  <button
                    className={`dm-ib dm-ring${plus ? ' x' : ''}`}
                    aria-label="添加"
                    onClick={() => setPlus(!plus)}
                  >
                    <Plus size={19} strokeWidth={2.2} />
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------------- 右上角更多 ---------------- */

/** 从 ··· 按钮里长出来、缩回去（一直挂着，开关只换 class，收起也有动画） */
function MoreMenu({ open, close, restart }: { open: boolean; close: () => void; restart: () => void }) {
  return (
    <>
      <button aria-label="关闭" className={`dm-scrim dm-clear${open ? ' on' : ''}`} onClick={close} />
      <div className={`dm-more${open ? ' on' : ''}`} inert={!open}>
        <button onClick={restart}>
          <RotateCcw size={18} />
          重新开始演示
        </button>
        <a href="/" target="_blank" rel="noreferrer" onClick={close}>
          <ExternalLink size={18} />
          打开物业后台
        </a>
      </div>
    </>
  );
}

/* ---------------- 分享面板：往下拖关闭 ---------------- */

function ShareSheet({ text, close }: { text: string; close: () => void }) {
  const toast = useToast();
  const [shown, setShown] = useState(false);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ y: number; t: number; v: number } | null>(null);
  useEffect(() => {
    requestAnimationFrame(() => setShown(true));
  }, []);
  const dismiss = () => {
    setShown(false);
    setDy(0);
    window.setTimeout(close, 380);
  };
  const down = (e: RPointerEvent) => {
    drag.current = { y: e.clientY, t: e.timeStamp, v: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const next = Math.max(0, e.clientY - d.y);
    d.v = (next - dy) / Math.max(1, e.timeStamp - d.t);
    d.t = e.timeStamp;
    setDy(next);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && (dy > 120 || d.v > 0.6)) dismiss();
    else setDy(0);
  };
  const copy = (what: string) =>
    navigator.clipboard?.writeText(what).then(
      () => toast('已复制'),
      () => toast('这个浏览器不让复制'),
    );
  return (
    <>
      <button aria-label="关闭" className={`dm-dim${shown ? ' on' : ''}`} onClick={dismiss} />
      <div
        className={`dm-sheet${shown ? ' on' : ''}${drag.current ? ' drag' : ''}`}
        style={shown ? { transform: `translateY(${dy}px)` } : undefined}
      >
        <div className="dm-grab-area" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <div className="dm-grab" />
          <h3>分享这条回复</h3>
          <div className="dm-sheet-st">收到链接的人都能查看这条消息</div>
        </div>
        <div className="dm-prev">
          <div className="dm-pcard">
            <div className="dm-pcard-a">{text}</div>
            <div className="dm-pcard-f">
              <span>澍智管家</span>
            </div>
          </div>
        </div>
        <div className="dm-pdots">
          <i />
          <i className="on" />
          <i />
        </div>
        <div className="dm-sacts">
          <button onClick={() => copy(`${location.origin}/r/demo/`)}>
            <span>
              <Link size={22} />
            </span>
            复制链接
          </button>
          <button onClick={() => toast('演示版：微信分享要在公众号里打开')}>
            <span>
              <MessageCircle size={22} />
            </span>
            微信
          </button>
          <button onClick={() => toast('演示版：社区还没接入')}>
            <span>
              <Users size={22} />
            </span>
            发到社区
          </button>
          <button onClick={() => copy(text)}>
            <span>
              <Copy size={22} />
            </span>
            复制文字
          </button>
        </div>
      </div>
    </>
  );
}
