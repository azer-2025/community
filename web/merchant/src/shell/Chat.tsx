import {
  ArrowUp,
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
  Square,
  Store,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api/client';
import { actContent } from '../api/marketing';
import { menuShows } from '../api/menu';
import {
  chat,
  chatFeedback,
  chatImage,
  type Draft,
  dropNotice,
  editNotice,
  FEEDBACK_REASONS,
  getNotices,
  getPushed,
  type Pushed,
  replyReview,
  type StaffNotice,
  sendNotice,
  voiceToText,
} from '../api/shop';
import { dayLabel } from './board';
import { useHome } from './home';
import { SUGGESTIONS } from './script';
import { bizFor, greeting, initial, TONE, tone, useToast } from './ui';
import { readAloud, useRecorder } from './voice';

/** 答复下面的入口卡片：按这句话调过的工具给（查了订单给「接单管理」……） */
interface LinkT {
  to: string;
  title: string;
  sub: string;
  icon: keyof typeof LINK_ICON;
}

interface Reply {
  /** 正文，**加粗**，空行分段，「1. 」开头的行排成编号列表 */
  text: string;
  /** 查了什么（中文名） */
  steps?: string[];
  /** 这句话写过的草稿：点确认才发出去 */
  drafts?: Draft[];
  links?: LinkT[];
  /** 哪段对话、哪次答复：点「有帮助」「回答不对」时带上（答不了的没有） */
  chatId?: number;
  traceId?: string;
}

const TOOL_LINKS: Record<string, LinkT> = {
  today_orders: { to: '/orders', title: '接单管理', sub: '接单、备好、通知居民取货', icon: 'orders' },
  sales_summary: { to: '/report', title: '经营报告', sub: '日报、周报、月报，前后翻', icon: 'report' },
  restock_advice: { to: '/goods', title: '商品与补货', sub: '爆品、滞销、补货建议', icon: 'data' },
  product_ranking: { to: '/goods', title: '商品与补货', sub: '爆品、滞销、补货建议', icon: 'data' },
  staffing_advice: { to: '/staffing', title: '排班建议', sub: '工作日、周末各时段几个人', icon: 'data' },
  list_reviews: { to: '/community', title: '社区 · 点评', sub: '居民的点评和你的回复', icon: 'reviews' },
  list_coupons: { to: '/coupons', title: '优惠券', sub: '发券、停发，看领了几张用了几张', icon: 'marketing' },
  booking_today: { to: '/booking', title: '预约排号', sub: '叫号、标到店，改排号和预约的设置', icon: 'orders' },
};

type Msg =
  | { id: number; role: 'me'; text: string; image?: string }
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
 * 首页（AI 店长对话）：和居民端的澍智管家同一个样子。每句话都交给 AI 店长智能体（shop-manager，经 MCP 网关，D-216、D-217）：
 * 一句话里几件事它自己决定先查什么、再写什么；对话存在中台，带 chat_id 接着说（「刚才那条」它知道是哪条）。
 * 它写的评价回复、营销文案、店内通知都是草稿，在答复下面画成卡片，店长点确认才发出去。
 */
export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [plus, setPlus] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { board } = useHome();
  const location = useLocation();
  const nav = useNavigate();
  /** 有待接单时菜单按钮上带个点，事情在抽屉「通知」里 */
  const todo = !!board?.orders.some((o) => o.status === 'new');

  useEffect(() => {
    const el = scroller.current;
    if (el && msgs.length > 0) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [msgs]);

  /** 这段对话在中台的编号；「新对话」清掉 */
  const [chatId, setChatId] = useState<number | null>(null);
  /** 对话里选的当前门店（多门店的店长才有得选）：没说哪家店时 AI 店长按这家查 */
  const [storeId, setStoreId] = useState<number | null>(null);
  /** 待发的图片：看图模型看完才能发；url 是手机上的预览 */
  const [attach, setAttach] = useState<{ url: string; note: string | null } | null>(null);
  /** 语音对话：这句的答复出来后念出来 */
  const readNext = useRef(false);

  /** 一条 AI 消息：先「正在想」，reply 到了再一个字一个字出来（预设回复也停一下，和模型一样） */
  const speak = (reply: Reply | Promise<Reply>) => {
    const id = nextId();
    setMsgs((list) => [...list, { id, role: 'ai', reply: { text: '' }, shown: 0, done: false }]);
    const wait = new Promise((ok) => window.setTimeout(ok, THINK_MS));
    // 模型没说话、只写了草稿时正文为空：直接算说完，草稿卡片照常出来
    const finish = (r: Reply) => (r.text ? 0 : 1);
    Promise.all([reply, wait]).then(([r]) => {
      if (readNext.current && r.text) readAloud(r.text);
      readNext.current = false;
      setMsgs((list) =>
        list.map((m) => (m.id === id && m.role === 'ai' ? { ...m, reply: r, done: finish(r) === 1 } : m)),
      );
      if (!r.text) return;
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

  const send = (text: string, aloud = false) => {
    const words = text.trim();
    if (!words || (attach && attach.note === null)) return;
    const image = attach;
    setAttach(null);
    readNext.current = aloud;
    setMsgs((list) => [...list, { id: nextId(), role: 'me', text: words, image: image?.url }]);
    // 答不了的照实说原因，不拿预设的话顶替
    speak(
      chat(words, chatId, { image_note: image?.note ?? '', store_id: storeId }).then(
        (r) => {
          setChatId(r.chat_id);
          const links = [
            ...new Map(r.tools.flatMap((t) => (TOOL_LINKS[t] ? [TOOL_LINKS[t]] : [])).map((l) => [l.to, l])).values(),
          ];
          return { text: r.text, steps: r.steps, drafts: r.drafts, links, chatId: r.chat_id, traceId: r.trace_id };
        },
        (e: unknown) => ({
          text: `AI 店长这会儿答不了：${e instanceof ApiError ? e.message : String(e)}`,
          links: [TOOL_LINKS.sales_summary],
        }),
      ),
    );
  };

  // 从「社区」点评、「接单分析」点进来：替店长把那句话说出去，再把路由 state 清掉（刷新、返回不会再说一遍）
  const say = (location.state as { say?: string } | null)?.say;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在带着 say 进来时说一次，send 每次渲染都是新的
  useEffect(() => {
    if (!say) return;
    send(say);
    nav('/', { replace: true, state: null });
  }, [say]);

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
            setChatId(null);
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

        <Composer
          plus={plus}
          setPlus={setPlus}
          onSend={send}
          storeId={storeId}
          setStoreId={setStoreId}
          attach={attach}
          setAttach={setAttach}
        />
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
  /** 点过的反馈：good 有帮助、bad 回答不对（选了原因交上去了）、asking 正在选原因 */
  const [rated, setRated] = useState<'good' | 'bad' | 'asking' | null>(null);

  if (m.role === 'me')
    return (
      <div className="dm-me">
        {m.image && <img src={m.image} alt="发给 AI 店长的图片" />}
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
      {done && reply.steps && reply.steps.length > 0 && <p className="mc-steps">查了：{reply.steps.join(' · ')}</p>}
      {done && reply.drafts?.map((d) => <DraftCard key={`${d.kind}-${d.id}`} draft={d} />)}
      {done && reply.links?.map((l) => <LinkCard key={l.to} link={l} />)}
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
          {reply.chatId !== undefined && (
            <>
              <button
                aria-label="有帮助"
                className={rated === 'good' ? 'on' : ''}
                disabled={rated !== null && rated !== 'asking'}
                onClick={() => {
                  setRated('good');
                  chatFeedback(reply.chatId as number, {
                    good: true,
                    trace_id: reply.traceId ?? '',
                    reply: reply.text,
                  }).then(
                    () => toast('谢谢，记下了'),
                    (e: unknown) => {
                      setRated(null);
                      toast(errorText(e));
                    },
                  );
                }}
              >
                <ThumbsUp size={18} fill={rated === 'good' ? 'currentColor' : 'none'} />
              </button>
              <button
                aria-label="回答不对"
                className={rated === 'bad' || rated === 'asking' ? 'on' : ''}
                disabled={rated === 'good' || rated === 'bad'}
                onClick={() => setRated(rated === 'asking' ? null : 'asking')}
              >
                <ThumbsDown size={18} fill={rated === 'bad' ? 'currentColor' : 'none'} />
              </button>
            </>
          )}
          <button aria-label="分享" onClick={() => onShare(reply.text.replaceAll('**', ''))}>
            <Share size={18} />
          </button>
        </div>
      )}
      {rated === 'asking' && reply.chatId !== undefined && (
        <Feedback
          chatId={reply.chatId}
          traceId={reply.traceId ?? ''}
          reply={reply.text}
          done={() => setRated('bad')}
          cancel={() => setRated(null)}
        />
      )}
    </div>
  );
}

/** 近 7 天接单柱状图（周边好店的订单），今天那根是实色 */
/** 点「回答不对」：选个原因，想多说一句再写，交给运营方对着追踪号查（D-225） */
function Feedback({
  chatId,
  traceId,
  reply,
  done,
  cancel,
}: {
  chatId: number;
  traceId: string;
  reply: string;
  done: () => void;
  cancel: () => void;
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await chatFeedback(chatId, { good: false, reason, text, trace_id: traceId, reply });
      toast('收到了，我们会对着这条改');
      done();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mc-fb">
      <div className="mc-fb-h">
        <b>哪里不对？</b>
        <button aria-label="不评了" onClick={cancel}>
          <X size={16} />
        </button>
      </div>
      <div className="mc-fb-rs">
        {FEEDBACK_REASONS.map((r) => (
          <button key={r} className={r === reason ? 'on' : ''} onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <input
        className="mc-fb-t"
        value={text}
        maxLength={200}
        onChange={(e) => setText(e.target.value)}
        placeholder="想多说一句也行（可以不填）"
      />
      <button className="dm-btn dm-btn-s" disabled={!reason || busy} onClick={submit}>
        {busy ? '交上去…' : '提交'}
      </button>
    </div>
  );
}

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

/* ---------------- 草稿卡片（D-217）：AI 店长只写草稿，店长在这里点确认才发出去 ---------------- */

function DraftCard({ draft }: { draft: Draft }) {
  if (draft.kind === 'review_reply' || draft.kind === 'nearby_review_reply') return <ReviewDraft draft={draft} />;
  if (draft.kind === 'marketing') return <MarketingDraft draft={draft} />;
  return <NoticeDraft draft={draft} />;
}

function DraftHead({ icon, color, title, sub }: { icon: ReactNode; color: string; title: string; sub: string }) {
  return (
    <div className="dm-album-h">
      <span className="dm-tile dm-c" style={tone(color)}>
        {icon}
      </span>
      <span className="dm-tx">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
    </div>
  );
}

/** 草稿框按字数撑开（一行大约 17 个字），不在框里再滚 */
const rowsFor = (text: string) => Math.min(8, Math.max(2, Math.ceil(text.length / 17)));

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ReviewDraft({ draft }: { draft: Extract<Draft, { kind: 'review_reply' | 'nearby_review_reply' }> }) {
  const toast = useToast();
  const r = draft.review;
  const [text, setText] = useState(r.draft || r.reply);
  const [sent, setSent] = useState(r.draft ? '' : r.reply);
  const [busy, setBusy] = useState(false);
  const confirm = () => {
    setBusy(true);
    replyReview(r, text)
      .then(
        (x) => {
          setSent(x.reply);
          toast('已回复，居民看得到了');
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="dm-card mc-card">
      <DraftHead
        icon={<MessageSquareReply size={18} />}
        color={TONE.green}
        title={sent ? '评价已回复' : '评价回复 · 草稿'}
        sub={`${r.store} · ${r.source_name} · ${r.who} · ${r.stars} 星`}
      />
      <p className="mc-quote">「{r.text || '只打了分，没写字'}」</p>
      {sent ? (
        <p className="mc-draft-done">已回复：{sent}</p>
      ) : (
        <>
          <textarea
            className="mk-edit"
            rows={rowsFor(text)}
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="dm-two">
            <button
              className="dm-btn dm-btn-l"
              onClick={() => navigator.clipboard?.writeText(text).then(() => toast('已复制'))}
            >
              复制
            </button>
            <button className="dm-btn" disabled={busy || !text.trim()} onClick={confirm}>
              {busy ? '正在发…' : '确认回复'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function MarketingDraft({ draft }: { draft: Extract<Draft, { kind: 'marketing' }> }) {
  const toast = useToast();
  const nav = useNavigate();
  const c = draft.content;
  const [status, setStatus] = useState(c.status);
  const [busy, setBusy] = useState(false);
  const blank = c.body.includes('〔待补');
  const blocked = c.flagged.length > 0 || blank;
  const confirm = () => {
    setBusy(true);
    actContent(c.id, 'confirm')
      .then(
        (x) => {
          setStatus(x.status);
          toast('已确认，到「营销内容」里发布');
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="dm-card mc-card">
      <DraftHead
        icon={<Megaphone size={18} />}
        color={TONE.orange}
        title={`${c.channel_name}文案 · ${status === 'draft' ? '草稿' : '已确认'}`}
        sub={status === 'draft' ? '确认后才能复制、发布' : '到「营销内容」里发布、推送'}
      />
      {c.title && <b className="mc-draft-title">{c.title}</b>}
      <p className="mc-draft-body">{c.body}</p>
      {blocked && (
        <p className="mc-draft-warn">
          {c.flagged.length > 0 && `有 ${c.flagged.length} 处广告法不让用的词`}
          {c.flagged.length > 0 && blank && '，'}
          {blank && '还有〔待补〕没填'}，改好才能确认
        </p>
      )}
      <div className="dm-two">
        <button className="dm-btn dm-btn-l" onClick={() => nav('/marketing')}>
          去营销内容{status === 'draft' ? '改' : '发布'}
        </button>
        {status === 'draft' && (
          <button className="dm-btn" disabled={busy || blocked} onClick={confirm}>
            {busy ? '正在确认…' : '确认'}
          </button>
        )}
      </div>
    </div>
  );
}

function NoticeDraft({ draft }: { draft: Extract<Draft, { kind: 'notice' }> }) {
  const toast = useToast();
  const [n, setN] = useState<StaffNotice | null>(draft.notice);
  const [text, setText] = useState(draft.notice.text);
  const [busy, setBusy] = useState(false);
  if (!n) return <div className="dm-card mc-card mc-draft-done">这条通知不要了，已删掉</div>;
  const send = () => {
    setBusy(true);
    (text.trim() === n.text ? Promise.resolve(n) : editNotice(n.id, text))
      .then((x) => sendNotice(x.id))
      .then(
        (x) => {
          setN(x);
          toast('已发给店员');
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const drop = () =>
    dropNotice(n.id).then(
      () => setN(null),
      (e: unknown) => toast(errorText(e)),
    );
  const sent = n.status === 'sent';
  return (
    <div className="dm-card mc-card">
      <DraftHead
        icon={<Store size={18} />}
        color={TONE.blue}
        title={sent ? '店内通知已发送' : '店内通知 · 草稿'}
        sub={`${n.store} · ${n.to.length ? `发给 ${n.to.join('、')}` : '这家店还没有店员账号'}`}
      />
      {sent ? (
        <p className="mc-draft-done">{n.text}</p>
      ) : (
        <>
          <textarea
            className="mk-edit"
            rows={rowsFor(text)}
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="dm-two">
            <button className="dm-btn dm-btn-l" onClick={drop}>
              不要了
            </button>
            <button className="dm-btn" disabled={busy || !text.trim() || n.to.length === 0} onClick={send}>
              {busy ? '正在发…' : '发送'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const LINK_ICON = {
  marketing: { icon: Megaphone, color: TONE.orange },
  orders: { icon: ClipboardList, color: TONE.blue },
  data: { icon: ChartColumn, color: TONE.indigo },
  report: { icon: FileText, color: TONE.blue },
  sales: { icon: FileSpreadsheet, color: TONE.green },
  reviews: { icon: MessageSquareReply, color: TONE.green },
};

/** 入口卡片：接单管理、经营报告、商品与补货、排班、点评 */
function LinkCard({ link }: { link: LinkT }) {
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

type Attach = { url: string; note: string | null } | null;

function Composer({
  plus,
  setPlus,
  onSend,
  storeId,
  setStoreId,
  attach,
  setAttach,
}: {
  plus: boolean;
  setPlus: (v: boolean) => void;
  onSend: (text: string, aloud?: boolean) => void;
  storeId: number | null;
  setStoreId: (id: number | null) => void;
  attach: Attach;
  setAttach: (a: Attach) => void;
}) {
  const [text, setText] = useState('');
  const toast = useToast();
  const nav = useNavigate();
  const { menu, owner, me } = useHome();
  const recorder = useRecorder();
  /** 录完在等转文字：input 填进输入框，talk 说完直接发、答复念出来 */
  const [hearing, setHearing] = useState<'input' | 'talk' | null>(null);
  const [mode, setMode] = useState<'input' | 'talk'>('input');
  const [picking, setPicking] = useState(false);
  const photo = useRef<HTMLInputElement>(null);
  const stores = me.merchant.store_list;
  const current = stores.find((s) => s.id === storeId);
  /** 运营端停发的服务不出快捷按钮，菜单没读出来先都不出（D-139）；店员没有营销 */
  const chips = SUGGESTIONS.filter((q) => menuShows(menu, q.key) && (owner || q.key !== 'marketing'));
  const waiting = attach !== null && attach.note === null;
  const submit = () => {
    if (!text.trim() || waiting) return;
    onSend(text);
    setText('');
  };
  const go = (to: string) => {
    setPlus(false);
    nav(to);
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPlus(false);
    const url = URL.createObjectURL(file);
    setAttach({ url, note: null });
    try {
      const { note } = await chatImage(file);
      setAttach({ url, note });
    } catch (e) {
      setAttach(null);
      toast(errorText(e));
    }
  };

  /** 麦克风：点一下开始录，再点一下停、转成文字（talk 时直接发） */
  const voice = async (how: 'input' | 'talk') => {
    if (recorder.state === 'rec') {
      const got = await recorder.stop();
      if (!got) return;
      setHearing(mode);
      try {
        const { text: said } = await voiceToText(got.audio, got.name);
        if (mode === 'talk') onSend(said, true);
        else setText((t) => (t ? `${t}${said}` : said));
      } catch (e) {
        toast(errorText(e));
      } finally {
        setHearing(null);
      }
      return;
    }
    try {
      setMode(how);
      await recorder.start();
    } catch (e) {
      toast(errorText(e));
    }
  };

  const items: { icon: ReactNode; label: string; act: () => void }[] = [
    {
      icon: <Camera size={22} />,
      label: '拍商品',
      act: () => (owner ? go('/products?snap=1') : toast('加商品要店长来做')),
    },
    { icon: <ImageIcon size={22} />, label: '照片', act: () => photo.current?.click() },
    {
      icon: <Paperclip size={22} />,
      label: '导入报表',
      act: () => (owner ? go('/sales') : toast('导入报表要店长来做')),
    },
  ];
  const recording = recorder.state === 'rec';

  return (
    <>
      <button
        aria-label="关闭"
        className={`dm-scrim${plus ? ' on' : ''}`}
        onClick={() => {
          setPlus(false);
          setPicking(false);
        }}
      />
      <div className={`dm-pop${plus ? ' on' : ''}`} inert={!plus}>
        {picking ? (
          <>
            <button className="dm-pi" onClick={() => setPicking(false)}>
              <span className="dm-pi-c">
                <Store size={22} />
              </span>
              选当前门店
            </button>
            <div className="dm-psep" />
            {[{ id: null, name: '全部门店' }, ...stores].map((s) => (
              <button
                key={s.id ?? 'all'}
                className={`dm-pi${s.id === storeId ? ' on' : ''}`}
                onClick={() => {
                  setStoreId(s.id);
                  setPicking(false);
                  setPlus(false);
                  toast(s.id === null ? '没说哪家店时按全部门店查' : `没说哪家店时按${s.name}查`);
                }}
              >
                <span className="dm-pi-c">{s.id === storeId ? '✓' : ''}</span>
                {s.name}
              </button>
            ))}
          </>
        ) : (
          <>
            {items.map((it) => (
              <button key={it.label} className="dm-pi" onClick={it.act}>
                <span className="dm-pi-c">{it.icon}</span>
                {it.label}
              </button>
            ))}
            <div className="dm-psep" />
            <button
              className="dm-pi"
              onClick={() => (stores.length > 1 ? setPicking(true) : toast(`只有一家门店：${stores[0]?.name ?? ''}`))}
            >
              <span className="dm-pi-c">
                <Store size={22} />
              </span>
              当前门店
              <span className="dm-pi-sub">
                {current?.name ?? (stores.length > 1 ? '全部门店' : (stores[0]?.name ?? me.merchant.name))}
                {stores.length > 1 && ' ›'}
              </span>
            </button>
          </>
        )}
      </div>
      <input
        ref={photo}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pickPhoto(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div className="dm-dock">
        {attach && (
          <div className="mc-att">
            <img src={attach.url} alt="待发的图片" />
            <span>{attach.note === null ? 'AI 店长在看这张图…' : '看过了，说说要它做什么'}</span>
            <button aria-label="不发这张图" onClick={() => setAttach(null)}>
              <X size={16} />
            </button>
          </div>
        )}
        {chips.length > 0 && !attach && !recording && (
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
          {recording || hearing ? (
            <div className="mc-rec" aria-live="polite">
              {recording ? (
                <>
                  <i />
                  {mode === 'talk' ? '在听，说完点右边停下，我直接发给 AI 店长' : '在听，说完点右边停下'}
                </>
              ) : (
                '正在转成文字…'
              )}
            </div>
          ) : (
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={current ? `问问 AI 店长（${current.name}）` : '问问 AI 店长'}
              enterKeyHint="send"
            />
          )}
          {recording ? (
            <button className="dm-voice mc-stop" aria-label="停下" onClick={() => voice(mode)}>
              <Square size={16} fill="currentColor" />
            </button>
          ) : text.trim() ? (
            <button className="dm-voice" aria-label="发送" onClick={submit} disabled={waiting}>
              <ArrowUp size={20} strokeWidth={2.2} />
            </button>
          ) : (
            <>
              <button className="dm-ib" aria-label="语音输入" onClick={() => voice('input')} disabled={!!hearing}>
                <Mic size={22} strokeWidth={1.7} />
              </button>
              <button className="dm-voice" aria-label="语音对话" onClick={() => voice('talk')} disabled={!!hearing}>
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
          <button
            onClick={() =>
              navigator.share ? navigator.share({ title: 'AI 店长', text }).catch(() => undefined) : copy(text)
            }
          >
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
  const { me, shop, owner, board, boardError, openSettings, menu, reloadMenu } = useHome();
  const [drafts, setDrafts] = useState<number | { error: string } | null>(null);
  const [pushed, setPushed] = useState<Pushed[] | { error: string } | null>(null);
  const [staff, setStaff] = useState<StaffNotice[] | { error: string } | null>(null);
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

  // 店内通知（D-217）：店员看店长发来的，店长看还没发的草稿
  useEffect(() => {
    if (!open) return;
    getNotices().then(setStaff, (e: unknown) => setStaff({ error: e instanceof ApiError ? e.message : String(e) }));
  }, [open]);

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
  if (Array.isArray(staff)) {
    if (owner) {
      const unsent = staff.filter((n) => n.status === 'draft');
      if (unsent.length > 0)
        notices.push({
          key: 'staff-drafts',
          icon: <Store size={20} strokeWidth={1.7} />,
          title: `${unsent.length} 条店内通知还没发`,
          sub: unsent[0].text,
        });
    } else
      for (const n of staff.slice(0, 3))
        notices.push({
          key: `staff-${n.id}`,
          icon: <Store size={20} strokeWidth={1.7} />,
          title: '店长的通知',
          sub: n.text,
        });
  }
  if (staff && !Array.isArray(staff))
    notices.push({
      key: 'staff-error',
      icon: <Store size={20} strokeWidth={1.7} />,
      title: '店内通知没读出来',
      sub: staff.error,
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

  const pinned = bizFor(me.user.role, menu).flatMap((g) => g.items.filter((s) => s.pin));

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
      {menu && 'error' in menu && (
        <p className="dm-dempty">
          功能清单没读出来：{menu.error}{' '}
          <button className="dm-link" onClick={reloadMenu}>
            重试
          </button>
        </p>
      )}
      {!menu && <p className="dm-dempty">正在读功能清单…</p>}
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
