import {
  ArrowUp,
  AtSign,
  AudioLines,
  Box,
  Camera,
  ChartColumn,
  ChevronRight,
  ClipboardList,
  Copy,
  Ellipsis,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Link,
  Megaphone,
  Menu,
  MessageCircle,
  MessageSquareReply,
  Mic,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Share,
  ShoppingBag,
  Store,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api/client';
import { chat, getPushed, getReport, type Pushed, type Report as ReportData, type Said } from '../api/shop';
import { dayLabel } from './board';
import { useHome } from './home';
import { type Reply, replyFor, reviewOf, SUGGESTIONS } from './script';
import { bizFor, greeting, initial, TONE, tone, useToast } from './ui';

type Msg =
  | { id: number; role: 'me'; text: string }
  | { id: number; role: 'ai'; reply: Reply; shown: number; done: boolean };

let seq = 0;
const nextId = () => {
  seq += 1;
  return seq;
};

/** 打字机速度：每 16ms 出几个字 */
const CHARS_PER_TICK = 2;
const THINK_MS = 650;

/**
 * 首页（AI 店长对话）：和居民端的澍智管家同一个样子。带卡片的几件事按 script.ts 直接回；其余的话交给 AI 店长智能体
 * （shop-manager，经 MCP 网关查经营数据，D-216），只带回之前的问答文字。
 */
export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [plus, setPlus] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { me, shop, owner, board } = useHome();
  const location = useLocation();
  const nav = useNavigate();
  /** 有待接单时菜单按钮上带个点，事情在抽屉「通知」里 */
  const todo = !!board?.orders.some((o) => o.status === 'new');

  useEffect(() => {
    const el = scroller.current;
    if (el && msgs.length > 0) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [msgs]);

  const [history, setHistory] = useState<Said[]>([]);

  /** 一条 AI 消息：先「正在想」，reply 到了再一个字一个字出来（预设回复也停一下，和模型一样） */
  const speak = (reply: Reply | Promise<Reply>) => {
    const id = nextId();
    setMsgs((list) => [...list, { id, role: 'ai', reply: { text: '' }, shown: 0, done: false }]);
    const wait = new Promise((ok) => window.setTimeout(ok, THINK_MS));
    Promise.all([reply, wait]).then(([r]) => {
      setMsgs((list) => list.map((m) => (m.id === id && m.role === 'ai' ? { ...m, reply: r } : m)));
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
    });
  };

  const send = (text: string) => {
    const words = text.trim();
    if (!words || !board) return;
    setMsgs((list) => [...list, { id: nextId(), role: 'me', text: words }]);
    const preset = replyFor(words, { shop, category: me.merchant.category, owner, board });
    if (preset) {
      speak(preset);
      return;
    }
    // 交给 AI 店长：答不了的照实说原因，不拿预设的话顶替
    speak(
      chat(words, history).then(
        (r) => {
          setHistory((h) => [...h, { role: 'user', content: words }, { role: 'assistant', content: r.text }]);
          return { text: r.text };
        },
        (e: unknown) => ({
          text: `AI 店长这会儿答不了：${e instanceof ApiError ? e.message : String(e)}`,
          link: { to: '/report', title: '经营报告', sub: '日报、周报、月报自己翻着看', icon: 'report' as const },
        }),
      ),
    );
  };

  // 从「技能」「数据」页点进来：替店长把那句话说出去，再把路由 state 清掉（刷新、返回不会再说一遍）
  const say = (location.state as { say?: string } | null)?.say;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在带着 say 进来、订单读好时说一次，send 每次渲染都是新的
  useEffect(() => {
    if (!say || !board) return;
    send(say);
    nav('/', { replace: true, state: null });
  }, [say, board]);

  return (
    <DrawerFrame open={drawer} setOpen={setDrawer}>
      <div className="dm-page">
        <div className="dm-edge" />
        <div className="dm-top">
          <button className="dm-cb dm-glass" aria-label="菜单" onClick={() => setDrawer(true)}>
            <Menu size={22} strokeWidth={1.7} />
            {todo && <span className="dm-cb-dot" />}
          </button>
          <button className="dm-cb dm-glass" aria-label="更多" onClick={() => setMore((v) => !v)}>
            <Ellipsis size={22} strokeWidth={1.7} />
          </button>
        </div>
        <MoreMenu
          open={more}
          close={() => setMore(false)}
          restart={() => {
            setMsgs([]);
            setHistory([]);
            setMore(false);
          }}
        />

        <div className="dm-scroll" ref={scroller}>
          {msgs.length === 0 ? (
            <Welcome />
          ) : (
            <div className="dm-msgs">
              {msgs.map((m) => (
                <Message key={m.id} m={m} onShare={(text) => setShare(text)} />
              ))}
            </div>
          )}
        </div>

        <Composer plus={plus} setPlus={setPlus} onSend={send} />
        {share !== null && <ShareSheet text={share} close={() => setShare(null)} />}
      </div>
    </DrawerFrame>
  );
}

/* ---------------- 首页（空对话） ---------------- */

function Welcome() {
  const { me } = useHome();
  return (
    <div className="dm-welcome">
      <div className="dm-hello">
        <span className="dm-hello-i">✦</span>
        <h1>
          {greeting()}，{me.user.name || me.user.role_name}
        </h1>
        <p>今天店里有什么要办？</p>
      </div>
    </div>
  );
}

/* ---------------- 消息 ---------------- */

/** **加粗**、空行分段、「1. 」开头的行排成编号列表 */
function RichText({ text }: { text: string }) {
  const blocks = text.split('\n\n');
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定文本拆出来的片段，顺序不变
        <b key={i}>{part.slice(2, -2)}</b>
      ) : (
        part
      ),
    );
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        if (lines.every((l) => l.startsWith('1. ')))
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同上
            <ol key={i}>
              {lines.map((l) => (
                <li key={l}>{inline(l.slice(3))}</li>
              ))}
            </ol>
          );
        // biome-ignore lint/suspicious/noArrayIndexKey: 同上
        return <p key={i}>{inline(b)}</p>;
      })}
    </>
  );
}

function Message({ m, onShare }: { m: Msg; onShare: (text: string) => void }) {
  const toast = useToast();
  const [liked, setLiked] = useState(false);

  if (m.role === 'me')
    return (
      <div className="dm-me">
        <div className="dm-bub">{m.text}</div>
      </div>
    );

  const { reply, shown, done } = m;
  const thinking = shown === 0 && !done;
  return (
    <div className="dm-ai">
      {thinking ? (
        <div className="dm-typing">
          <i />
          <i />
          <i />
        </div>
      ) : (
        <RichText text={reply.text.slice(0, shown)} />
      )}
      {done && reply.card === 'week' && <WeekCard />}
      {done && reply.card === 'report' && <ReportCard />}
      {done && reply.card === 'review' && <ReviewCard />}
      {done && reply.link && <LinkCard link={reply.link} />}
      {done && (
        <div className="dm-acts">
          <button
            aria-label="复制"
            onClick={() => {
              navigator.clipboard?.writeText(reply.text.replaceAll('**', '')).then(
                () => toast('已复制'),
                () => toast('这个浏览器不让复制'),
              );
            }}
          >
            <Copy size={18} />
          </button>
          <button aria-label="有帮助" className={liked ? 'on' : ''} onClick={() => setLiked((v) => !v)}>
            <ThumbsUp size={18} fill={liked ? 'currentColor' : 'none'} />
          </button>
          <button aria-label="回答不对" onClick={() => toast('演示版：反馈回答还没接入')}>
            <ThumbsDown size={18} />
          </button>
          <button aria-label="分享" onClick={() => onShare(reply.text.replaceAll('**', ''))}>
            <Share size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

/** 近 7 天接单柱状图（周边好店的订单），今天那根是实色 */
export function WeekBars() {
  const { board } = useHome();
  if (!board) return null;
  const week = board.week;
  const max = Math.max(...week.map((d) => d.orders), 1);
  return (
    <div className="mc-bars">
      {week.map((d, i) => (
        <div key={d.day} className={`mc-bar${i === week.length - 1 ? ' on' : ''}`}>
          <small>{d.orders}</small>
          <i style={{ height: `${Math.max(6, (d.orders / max) * 100)}%` }} />
          <span>{i === week.length - 1 ? '今天' : dayLabel(d.day)}</span>
        </div>
      ))}
    </div>
  );
}

function WeekCard() {
  const { board } = useHome();
  if (!board) return null;
  return (
    <div className="dm-card mc-card">
      <div className="dm-album-h">
        <span className="dm-tile dm-c" style={tone(TONE.indigo)}>
          <ChartColumn size={18} />
        </span>
        <span className="dm-tx">
          <b>近 7 天接单</b>
          <small>周边好店的订单</small>
        </span>
      </div>
      <WeekBars />
    </div>
  );
}

/** 昨天的日报（周边好店 + 收银数据，GET /api/merchant/shop/report），一键复制 */
function ReportCard() {
  const toast = useToast();
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getReport('day').then(setData, (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)));
  }, []);
  if (error) return <div className="dm-banner">日报没读出来：{error}</div>;
  if (!data) return <i className="sk mc-ord-sk" />;
  return (
    <div className="dm-card mc-card">
      <pre className="mc-report">{data.text}</pre>
      <button
        className="dm-btn dm-btn-l dm-full"
        onClick={() =>
          navigator.clipboard?.writeText(data.text).then(
            () => toast('日报已复制'),
            () => toast('这个浏览器不让复制'),
          )
        }
      >
        <Copy size={15} />
        复制日报
      </button>
    </div>
  );
}

function ReviewCard() {
  const toast = useToast();
  const { me, board } = useHome();
  const text = reviewOf(me.merchant.category, board?.stats.top[0]?.name).reply;
  return (
    <div className="dm-card mc-card">
      <div className="dm-album-h">
        <span className="dm-tile dm-c" style={tone(TONE.green)}>
          <MessageSquareReply size={18} />
        </span>
        <span className="dm-tx">
          <b>回复稿</b>
          <small>发出前可以改</small>
        </span>
      </div>
      <p className="mc-quote">{text}</p>
      <div className="dm-two">
        <button
          className="dm-btn dm-btn-l"
          onClick={() =>
            navigator.clipboard?.writeText(text).then(
              () => toast('已复制'),
              () => toast('这个浏览器不让复制'),
            )
          }
        >
          复制
        </button>
        <button className="dm-btn" onClick={() => toast('演示版：评价回复还没接入')}>
          发布回复
        </button>
      </div>
    </div>
  );
}

const LINK_ICON = {
  marketing: { icon: Megaphone, color: TONE.orange },
  orders: { icon: ClipboardList, color: TONE.blue },
  data: { icon: ChartColumn, color: TONE.indigo },
  report: { icon: FileText, color: TONE.blue },
  sales: { icon: FileSpreadsheet, color: TONE.green },
};

/** 入口卡片：AI 营销、接单管理、接单分析、经营报告、销售数据 */
function LinkCard({ link }: { link: NonNullable<Reply['link']> }) {
  const nav = useNavigate();
  const { icon: Icon, color } = LINK_ICON[link.icon];
  return (
    <button className="dm-card dm-link" onClick={() => nav(link.to)}>
      <span className="dm-tile dm-c" style={tone(color)}>
        <Icon size={18} />
      </span>
      <span className="dm-tx">
        <b>{link.title}</b>
        <small>{link.sub}</small>
      </span>
      <ChevronRight size={18} className="dm-chev" />
    </button>
  );
}

/* ---------------- 输入区与 ＋ 弹层 ---------------- */

const CHIP_ICON = {
  megaphone: Megaphone,
  bag: ShoppingBag,
  chart: ChartColumn,
  file: FileText,
  reply: MessageSquareReply,
  box: Box,
};

function Composer({
  plus,
  setPlus,
  onSend,
}: {
  plus: boolean;
  setPlus: (v: boolean) => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const toast = useToast();
  const nav = useNavigate();
  const { skills, owner, me } = useHome();
  /** 关掉的技能不出快捷按钮；店员没有营销 */
  const chips = SUGGESTIONS.filter((q) => skills[q.skill] && (owner || q.skill !== 'marketing'));
  const submit = () => {
    if (!text.trim()) return;
    onSend(text);
    setText('');
  };
  const go = (to: string) => {
    setPlus(false);
    nav(to);
  };

  const items: { icon: ReactNode; label: string; act: () => void }[] = [
    { icon: <Camera size={22} />, label: '拍商品', act: () => toast('演示版：拍照上架商品还没接入') },
    { icon: <ImageIcon size={22} />, label: '照片', act: () => toast('演示版：发图片还没接入') },
    {
      icon: <Paperclip size={22} />,
      label: '导入报表',
      act: () => (owner ? go('/sales') : toast('导入报表要店长来做')),
    },
    { icon: <AtSign size={22} />, label: '技能', act: () => go('/skills') },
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
        <button className="dm-pi" onClick={() => toast('演示版：多门店切换还没接入')}>
          <span className="dm-pi-c">
            <Store size={22} />
          </span>
          当前门店<span className="dm-pi-sub">{me.merchant.store_list[0]?.name ?? me.merchant.name} ›</span>
        </button>
      </div>

      <div className="dm-dock">
        {chips.length > 0 && (
          <div className="dm-chips">
            {chips.map((q) => {
              const Icon = CHIP_ICON[q.icon];
              return (
                <button key={q.label} className="dm-chip" onClick={() => onSend(q.text)}>
                  <Icon size={16} strokeWidth={1.8} />
                  {q.label}
                </button>
              );
            })}
          </div>
        )}
        <div className="dm-inp dm-glass">
          <button className={`dm-ib${plus ? ' x' : ''}`} aria-label="添加" onClick={() => setPlus(!plus)}>
            <Plus size={24} strokeWidth={1.7} />
          </button>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="问问 AI 店长"
            enterKeyHint="send"
          />
          {text.trim() ? (
            <button className="dm-voice" aria-label="发送" onClick={submit}>
              <ArrowUp size={20} strokeWidth={2.2} />
            </button>
          ) : (
            <>
              <button className="dm-ib" aria-label="语音输入" onClick={() => toast('演示版：语音输入还没接入')}>
                <Mic size={22} strokeWidth={1.7} />
              </button>
              <button className="dm-voice" aria-label="语音对话" onClick={() => toast('演示版：语音对话还没接入')}>
                <AudioLines size={20} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------------- 右上角更多 ---------------- */

function MoreMenu({ open, close, restart }: { open: boolean; close: () => void; restart: () => void }) {
  const { openSettings } = useHome();
  return (
    <>
      <button aria-label="关闭" className={`dm-scrim dm-clear${open ? ' on' : ''}`} onClick={close} />
      <div className={`dm-more${open ? ' on' : ''}`} inert={!open}>
        <button onClick={restart}>
          <RotateCcw size={18} />
          清空对话
        </button>
        <button
          onClick={() => {
            close();
            openSettings();
          }}
        >
          <Settings size={18} />
          设置
        </button>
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
          <div className="dm-sheet-st">发给合伙人、店员</div>
        </div>
        <div className="dm-prev">
          <div className="dm-pcard">
            <div className="dm-pcard-a">{text}</div>
            <div className="dm-pcard-f">
              <span>AI 店长</span>
            </div>
          </div>
        </div>
        <div className="dm-pdots">
          <i />
          <i className="on" />
          <i />
        </div>
        <div className="dm-sacts">
          <button onClick={() => copy(`${location.origin}/m/`)}>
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

/* ---------------- 抽屉：跟手拖、按速度决定开合 ---------------- */

const SPRING = 'transform .5s cubic-bezier(.32,.72,0,1)';

function DrawerFrame({
  open,
  setOpen,
  children,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  children: ReactNode;
}) {
  const width = Math.min(window.innerWidth * 0.84, 330);
  const [drag, setDrag] = useState<number | null>(null); // 拖动中的打开程度 0～1
  const g = useRef<{ x: number; y: number; p0: number; t: number; v: number; locked: boolean | null } | null>(null);
  const p = drag ?? (open ? 1 : 0);

  // 底部菜单不在这个框里（挂在导航栈上，见 Stack.tsx），靠这两个 CSS 变量跟着对话页一起右移、变淡
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--dm-dp', String(p));
    root.style.setProperty('--dm-dw', `${width}px`);
    root.classList.toggle('dm-ddrag', drag !== null);
  }, [p, width, drag]);
  useEffect(
    () => () => {
      const root = document.documentElement;
      root.style.removeProperty('--dm-dp');
      root.style.removeProperty('--dm-dw');
      root.classList.remove('dm-ddrag');
    },
    [],
  );

  /** 关着时在对话页任何地方往右滑都能拉开；横向滚动的快捷按钮、弹层、输入框、玻璃圆按钮的手势留给它们自己 */
  const OWN_GESTURE = '.dm-chips, .dm-sheet, .dm-pop, .dm-more, input, .dm-cb';
  const down = (e: RPointerEvent) => {
    if (!open && (e.target as HTMLElement).closest(OWN_GESTURE)) return;
    g.current = { x: e.clientX, y: e.clientY, p0: open ? 1 : 0, t: e.timeStamp, v: 0, locked: null };
  };
  const move = (e: RPointerEvent) => {
    const s = g.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (s.locked === null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      s.locked = Math.abs(dx) > Math.abs(dy) && (s.p0 === 0 ? dx > 0 : dx < 0);
      if (s.locked) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (!s.locked) return;
    const next = Math.min(1, Math.max(0, s.p0 + dx / width));
    s.v = ((next - (drag ?? s.p0)) * width) / Math.max(1, e.timeStamp - s.t);
    s.t = e.timeStamp;
    setDrag(next);
  };
  const up = () => {
    const s = g.current;
    g.current = null;
    if (!s?.locked || drag === null) {
      setDrag(null);
      return;
    }
    // 按速度往前推一段再决定停在哪边（Apple 的 project 公式，减速率 0.998）
    const projected = drag + (s.v * 0.998) / (1 - 0.998) / width;
    setOpen(projected > 0.5);
    setDrag(null);
  };

  const anim = drag === null ? SPRING : 'none';
  return (
    <div className="dm-frame" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <aside
        className="dm-drawer"
        style={{ width, transform: `translateX(${(p - 1) * 0.3 * width}px)`, transition: anim }}
        onPointerDown={down}
      >
        <DrawerBody open={open} close={() => setOpen(false)} />
      </aside>
      <div
        className={`dm-main${p > 0 ? ' pushed' : ''}`}
        onPointerDown={down}
        style={{
          transform: `translateX(${p * width}px) scale(${1 - p * 0.06})`,
          borderRadius: `${p * 34}px`,
          transition: drag === null ? `${SPRING}, border-radius .5s` : 'none',
        }}
      >
        {children}
        {p > 0 && (
          <button
            aria-label="关上菜单"
            className="dm-main-cover"
            style={{ opacity: p }}
            onClick={() => drag === null && setOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

interface Notice {
  key: string;
  icon: ReactNode;
  title: string;
  sub: string;
  dot?: boolean;
  go?: () => void;
}

interface Contents {
  total: number;
  items: { status: string }[];
}

function DrawerBody({ open, close }: { open: boolean; close: () => void }) {
  const nav = useNavigate();
  const { me, shop, owner, board, boardError, openSettings } = useHome();
  const [drafts, setDrafts] = useState<number | { error: string } | null>(null);
  const [pushed, setPushed] = useState<Pushed[] | { error: string } | null>(null);
  const go = (to: string) => {
    close();
    nav(to);
  };

  // 每次拉开抽屉读一次营销草稿数（真实数据；店员没有营销内容）
  useEffect(() => {
    if (!open || !owner) return;
    api<Contents>('/api/merchant/marketing/contents?size=60').then(
      (r) => setDrafts(r.items.filter((c) => c.status === 'draft').length),
      (e: unknown) => setDrafts({ error: e instanceof ApiError ? e.message : String(e) }),
    );
    // 每天 8 点推来的报告（B3-55）：没看过的放进通知
    getPushed().then(
      (r) => setPushed(r.items.filter((p) => !p.read)),
      (e: unknown) => setPushed({ error: e instanceof ApiError ? e.message : String(e) }),
    );
  }, [open, owner]);

  const notices: Notice[] = [];
  if (boardError)
    notices.push({
      key: 'orders-error',
      icon: <ShoppingBag size={20} strokeWidth={1.7} />,
      title: '订单没读出来',
      sub: boardError,
    });
  if (board) {
    const fresh = board.orders.filter((o) => o.status === 'new');
    if (fresh.length > 0)
      notices.push({
        key: 'orders',
        icon: <ShoppingBag size={20} strokeWidth={1.7} />,
        title: `${fresh.length} 单待接单`,
        sub: `${fresh[0].no} · ${fresh[0].items.map((x) => x.name).join('、')}`,
        dot: true,
        go: () => go('/orders'),
      });
  }
  if (Array.isArray(pushed))
    for (const p of pushed.slice(0, 3))
      notices.push({
        key: `pushed-${p.id}`,
        icon: <FileText size={20} strokeWidth={1.7} />,
        title: `${p.label}${p.kind_name}推来了`,
        sub: p.text.split('\n')[1] ?? '点开看全文',
        dot: true,
        go: () => go('/report'),
      });
  if (pushed && !Array.isArray(pushed))
    notices.push({
      key: 'pushed-error',
      icon: <FileText size={20} strokeWidth={1.7} />,
      title: '推送的日报没读出来',
      sub: pushed.error,
    });
  if (typeof drafts === 'number' && drafts > 0)
    notices.push({
      key: 'drafts',
      icon: <Megaphone size={20} strokeWidth={1.7} />,
      title: `${drafts} 篇营销文案还是草稿`,
      sub: '改好就能发',
      go: () => go('/marketing'),
    });
  if (drafts && typeof drafts === 'object')
    notices.push({
      key: 'drafts-error',
      icon: <Megaphone size={20} strokeWidth={1.7} />,
      title: '营销文案没读出来',
      sub: drafts.error,
    });

  const pinned = bizFor(me.user.role).flatMap((g) => g.items.filter((s) => s.pin));

  return (
    <div className="dm-dbody">
      <div className="dm-srch">
        <Search size={17} />
        搜索功能、聊天记录
      </div>
      <button className="dm-nv on" onClick={close}>
        <span className="dm-nv-i">✦</span>
        AI 店长
      </button>

      <div className="dm-dg">
        <b>通知</b>
        {(board || boardError) && <span>{notices.length} 条</span>}
      </div>
      {board || boardError ? (
        notices.map((n) => (
          <button key={n.key} className="dm-dn" onClick={n.go} disabled={!n.go}>
            <span className="dm-dn-i">{n.icon}</span>
            <span className="dm-dn-t">
              <b>{n.title}</b>
              <small>{n.sub}</small>
            </span>
            {n.dot && <span className="dm-dot" />}
          </button>
        ))
      ) : (
        <p className="dm-dempty">正在读本店商品…</p>
      )}

      <div className="dm-dg">
        <b>常用应用</b>
      </div>
      {pinned.map((s) => (
        <button key={s.name} className="dm-da" onClick={() => s.to && go(s.to)}>
          <span className="dm-c" style={tone(s.color)}>
            <s.icon size={21} strokeWidth={1.7} />
          </span>
          {s.name}
        </button>
      ))}
      <button className="dm-da" onClick={() => go('/biz')}>
        <span>
          <LayoutGrid size={21} strokeWidth={1.7} />
        </span>
        全部功能
        <ChevronRight size={16} className="dm-chev" />
      </button>

      <div className="dm-dpad" />
      <div className="dm-dfoot">
        <button className="dm-who" onClick={() => go('/mine')}>
          <span className="dm-av">{initial(shop)}</span>
          <span>
            <b>{shop}</b>
            <small>
              {me.user.name || me.user.phone} · {me.user.role_name}
            </small>
          </span>
        </button>
        <button
          className="dm-cb dm-glass dm-cb-s"
          aria-label="设置"
          onClick={() => {
            close();
            openSettings();
          }}
        >
          <Settings size={18} />
        </button>
      </div>
    </div>
  );
}
