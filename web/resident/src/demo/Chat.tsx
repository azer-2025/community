import {
  ArrowUp,
  AtSign,
  AudioLines,
  BrushCleaning,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Droplets,
  Ellipsis,
  ExternalLink,
  HandCoins,
  Image as ImageIcon,
  Images,
  LayoutGrid,
  Link,
  Megaphone,
  Menu,
  MessageCircle,
  Mic,
  Package,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Share,
  ShoppingBag,
  ThumbsDown,
  ThumbsUp,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { type DemoTicket, demoApi } from './api';
import { useHome } from './DemoApp';
import { FeedbackSheet } from './Feedback';
import { type OptionCard, REPAIR_DRAFT, type Reply, replyFor, SUGGESTIONS } from './script';
import { greeting, initial, SERVICE_GROUPS, shortTime, TONE, tone, useToast } from './ui';

type Msg =
  | { id: number; role: 'me'; text: string; photo?: string }
  | { id: number; role: 'ai'; reply: Reply; shown: number; done: boolean }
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
  const [drawer, setDrawer] = useState(false);
  const [plus, setPlus] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const [bad, setBad] = useState<{ question: string; answer: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const { reload } = useHome();

  const patch = (id: number, fn: (m: Msg) => Msg) => setMsgs((list) => list.map((m) => (m.id === id ? fn(m) : m)));

  // 新消息、打字过程中都贴着底部
  // biome-ignore lint/correctness/useExhaustiveDependencies: 消息变了就滚到底
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [msgs]);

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

  const send = (text: string, photo?: string) => {
    const words = text.trim() || (photo ? '卫生间吊顶在滴水，怎么办' : '');
    if (!words) return;
    setMsgs((list) => [...list, { id: nextId(), role: 'me', text: words, photo }]);
    speak(replyFor(words, !!photo));
  };

  const onCard = (card: OptionCard) => {
    if (card.action === 'toast') {
      toast(card.toast ?? '演示版还没接入');
      return;
    }
    setMsgs((list) => [...list, { id: nextId(), role: 'confirm', state: 'ask' }]);
  };

  const confirm = async (id: number) => {
    patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'sending' } : m));
    try {
      const ticket = await demoApi.newTicket(REPAIR_DRAFT);
      patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'sent' } : m));
      setMsgs((list) => [...list, { id: nextId(), role: 'ticket', ticket }]);
      reload();
    } catch (e) {
      patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'ask' } : m));
      const text = e instanceof ApiError ? e.message : String(e);
      setMsgs((list) => [...list, { id: nextId(), role: 'error', text: `报修没有提交成功：${text}` }]);
    }
  };

  const cancel = (id: number) => patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'cancelled' } : m));

  return (
    <DrawerFrame open={drawer} setOpen={setDrawer}>
      <div className="dm-page">
        <div className="dm-edge" />
        <div className="dm-top">
          <button className="dm-cb dm-glass" aria-label="菜单" onClick={() => setDrawer(true)}>
            <Menu size={22} strokeWidth={1.7} />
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
            setMore(false);
          }}
        />

        <div className="dm-scroll" ref={scroller}>
          {msgs.length === 0 ? (
            <Welcome onSay={(t) => send(t)} />
          ) : (
            <div className="dm-msgs">
              {msgs.map((m) => (
                <Message
                  key={m.id}
                  m={m}
                  onCard={onCard}
                  onConfirm={confirm}
                  onCancel={cancel}
                  onShare={(text) => setShare(text)}
                  onBad={(answer) => setBad({ question: questionBefore(msgs, m.id), answer })}
                />
              ))}
            </div>
          )}
        </div>

        <Composer plus={plus} setPlus={setPlus} onSend={send} />
        {share !== null && <ShareSheet text={share} close={() => setShare(null)} />}
        {bad && <FeedbackSheet question={bad.question} answer={bad.answer} onClose={() => setBad(null)} />}
      </div>
    </DrawerFrame>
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

/** 房屋、今天的事还没读回来：和首屏骨架（index.html、Skeleton.tsx）同一个位置、同样大小，读回来原地换成内容 */
function WelcomeSkeleton() {
  return (
    <div role="status" aria-label="加载中">
      <div className="dm-hello dm-hello-sk">
        <i className="sk" style={{ width: '58%', height: 32, borderRadius: 10 }} />
        <i className="sk" style={{ width: '42%', height: 14 }} />
      </div>
      <div className="dm-sec">
        <i className="sk" style={{ width: 56, height: 20, borderRadius: 6 }} />
      </div>
      <div className="dm-group">
        {[0, 1, 2].map((i) => (
          <div key={i} className="dm-row">
            <i className="sk" style={{ width: 34, height: 34, borderRadius: 10, flex: 'none' }} />
            <span className="dm-tx">
              <i className="sk" style={{ width: '62%', height: 13 }} />
              <i className="sk" style={{ width: '38%', height: 11, marginTop: 9 }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Welcome({ onSay }: { onSay: (t: string) => void }) {
  const { home } = useHome();
  const nav = useNavigate();
  const icons = {
    camera: Camera,
    water: Droplets,
    users: Users,
    images: Images,
    package: Package,
    coins: HandCoins,
    broom: BrushCleaning,
  };
  const rows: { icon: ReactNode; color: string; title: string; sub: string; dot?: boolean; go?: () => void }[] = [];
  if (home) {
    if (home.open_tickets > 0)
      rows.push({
        icon: <Wrench size={18} />,
        color: TONE.orange,
        title: `${home.open_tickets} 张工单在处理`,
        sub: '点开看师傅进度',
        dot: true,
        go: () => nav('/demo/tickets'),
      });
    rows.push(
      home.parcels.length > 0
        ? {
            icon: <Package size={18} />,
            color: TONE.brown,
            title: `${home.parcels.length} 件快递到驿站`,
            sub: `${home.parcels[0].carrier} · 取件码 ${home.parcels[0].pickup_code}`,
            go: () => nav('/demo/parcels'),
          }
        : { icon: <Package size={18} />, color: TONE.brown, title: '没有待取的快递', sub: '到了会提醒你' },
    );
    if (home.notices[0])
      rows.push({
        icon: <Megaphone size={18} />,
        color: TONE.red,
        title: home.notices[0].title,
        sub: home.notices[0].kind === 'activity' ? '社区活动' : '社区通知',
      });
  }
  return (
    <div className="dm-welcome">
      {home ? (
        <div className="dm-hello">
          <h1>
            {greeting()}，{home.name}
          </h1>
          <p>{home.house}</p>
        </div>
      ) : (
        <WelcomeSkeleton />
      )}
      {rows.length > 0 && (
        <>
          <div className="dm-sec">
            <b>今天</b>
            <span>{rows.length} 件事</span>
          </div>
          <div className="dm-group">
            {rows.map((r) => (
              <button key={r.title} className="dm-row" onClick={r.go} disabled={!r.go}>
                <span className="dm-tile dm-c" style={tone(r.color)}>
                  {r.icon}
                </span>
                <span className="dm-tx">
                  <b>{r.title}</b>
                  <small>{r.sub}</small>
                </span>
                {r.dot && <span className="dm-dot" />}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="dm-sec">
        <b>试试这样说</b>
      </div>
      <div className="dm-sugs">
        {SUGGESTIONS.map((s) => {
          const Icon = icons[s.icon];
          return (
            <button key={s.text} className="dm-sug" onClick={() => onSay(s.text)}>
              <Icon size={18} />
              {s.text}
            </button>
          );
        })}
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

function Message({
  m,
  onCard,
  onConfirm,
  onCancel,
  onShare,
  onBad,
}: {
  m: Msg;
  onCard: (c: OptionCard) => void;
  onConfirm: (id: number) => void;
  onCancel: (id: number) => void;
  onShare: (text: string) => void;
  /** 点「回答不对」：传这条回答，Chat 找出它回的是哪句话 */
  onBad: (answer: string) => void;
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
        <div className="dm-card dm-confirm">
          <dl>
            <dt>报修位置</dt>
            <dd>{home?.house}</dd>
            <dt>问题</dt>
            <dd>{REPAIR_DRAFT.title}</dd>
            <dt>分类</dt>
            <dd>{REPAIR_DRAFT.category}</dd>
            <dt>紧急程度</dt>
            <dd>紧急 · 2 小时内处理</dd>
            <dt>说明</dt>
            <dd>{REPAIR_DRAFT.description}</dd>
          </dl>
          {m.state === 'sent' ? (
            <div className="dm-note">
              <Check size={16} /> 已提交
            </div>
          ) : m.state === 'cancelled' ? (
            <div className="dm-note">先不报了，需要随时跟我说</div>
          ) : (
            <div className="dm-two">
              <button className="dm-btn dm-btn-l" onClick={() => onCancel(m.id)} disabled={m.state === 'sending'}>
                先不报
              </button>
              <button className="dm-btn" onClick={() => onConfirm(m.id)} disabled={m.state === 'sending'}>
                {m.state === 'sending' ? '提交中…' : '确认报修'}
              </button>
            </div>
          )}
        </div>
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
          <button className="dm-btn dm-btn-l dm-full" onClick={() => nav('/demo/tickets')}>
            看进度
          </button>
        </div>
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
      {done && reply.album && <AlbumCard />}
      {done && reply.parcels && <ParcelsCard />}
      {done && reply.link && <LinkCard link={reply.link} />}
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
          <button aria-label="回答不对" onClick={() => onBad(reply.text)}>
            <ThumbsDown size={18} />
          </button>
          <button aria-label="分享" onClick={() => onShare(reply.text.replaceAll('**', ''))}>
            <Share size={18} />
          </button>
          <button aria-label="更多" onClick={() => toast('演示版：更多操作还没接入')}>
            <Ellipsis size={18} />
          </button>
          <span className="dm-src">
            <i>物</i>
            <i>修</i>
            来源
          </span>
        </div>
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
        <span className="dm-tile dm-c" style={tone(TONE.pink)}>
          <Images size={18} />
        </span>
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
      <button className="dm-btn dm-btn-l dm-full" onClick={() => nav('/s/album/')}>
        打开家庭相册
      </button>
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
        <span className="dm-tile dm-c" style={tone(TONE.brown)}>
          <Package size={18} />
        </span>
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

/** 入口卡片：惠民政策、生活助手 */
function LinkCard({ link }: { link: NonNullable<Reply['link']> }) {
  const nav = useNavigate();
  const Icon = link.icon === 'policy' ? HandCoins : BrushCleaning;
  return (
    <button className="dm-card dm-link" onClick={() => nav(link.to)}>
      <span className="dm-tile dm-c" style={tone(TONE[link.tone])}>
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

function Composer({
  plus,
  setPlus,
  onSend,
}: {
  plus: boolean;
  setPlus: (v: boolean) => void;
  onSend: (text: string, photo?: string) => void;
}) {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<string>();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) setPhoto(URL.createObjectURL(f));
    setPlus(false);
  };
  const submit = () => {
    if (!text.trim() && !photo) return;
    onSend(text, photo);
    setText('');
    setPhoto(undefined);
  };

  const items: { icon: ReactNode; label: string; act: () => void; sub?: string }[] = [
    { icon: <Camera size={22} />, label: '相机', act: () => camera.current?.click() },
    { icon: <ImageIcon size={22} />, label: '照片', act: () => album.current?.click() },
    { icon: <Paperclip size={22} />, label: '文件', act: () => toast('演示版：发文件还没接入') },
    { icon: <AtSign size={22} />, label: '技能', act: () => toast('技能在菜单里的「AI 超市」') },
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

      <div className="dm-dock">
        {photo && (
          <div className="dm-attach">
            <img src={photo} alt="" />
            <button aria-label="去掉照片" onClick={() => setPhoto(undefined)}>
              <X size={14} />
            </button>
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
            placeholder={photo ? '说说照片里的问题' : '问问澍智管家'}
            enterKeyHint="send"
          />
          {text.trim() || photo ? (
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

  /** 关着时在对话页任何地方往右滑都能拉开（像 ChatGPT）；横向滚动的卡片、弹层、输入框里的手势留给它们自己，
   *  玻璃圆按钮按住拖是在拉按钮（glass.ts），也不拉抽屉 */
  const OWN_GESTURE = '.dm-opts, .dm-sheet, .dm-pop, .dm-more, input, .dm-cb';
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
      // 横向为主才算拉抽屉；关着时只认往右，开着时只认往左
      s.locked = Math.abs(dx) > Math.abs(dy) && (s.p0 === 0 ? dx > 0 : dx < 0);
      if (s.locked) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (!s.locked) return;
    const next = Math.min(1, Math.max(0, s.p0 + dx / width));
    s.v = ((next - (drag ?? s.p0)) * width) / Math.max(1, e.timeStamp - s.t); // px/ms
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
        <DrawerBody close={() => setOpen(false)} />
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

function DrawerBody({ close }: { close: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const { home, openSettings } = useHome();
  // 抽屉合上和新页推进来同时发生，不等
  const go = (to: string) => {
    close();
    nav(to);
  };
  return (
    <div className="dm-dbody">
      <div className="dm-srch">
        <Search size={17} />
        搜索服务、聊天记录
      </div>
      <button className="dm-nv on" onClick={close}>
        <span className="dm-nv-i">✦</span>
        澍智管家
        {home && home.open_tickets > 0 && (
          <small>
            <span className="dm-live" />
            在办 {home.open_tickets}
          </small>
        )}
      </button>
      <div className="dm-qk">
        <button onClick={() => toast('演示版：AI 超市还没接入')}>
          <ShoppingBag size={16} />
          AI 超市
        </button>
        <button onClick={() => toast('演示版：社区还没接入')}>
          <Users size={16} />
          社区
        </button>
        <button onClick={() => go('/demo/svc')}>
          <LayoutGrid size={16} />
          服务大厅
        </button>
      </div>
      {SERVICE_GROUPS.map((g) => (
        <div key={g.name}>
          <div className="dm-dg">
            <b>{g.name}</b>
            <span>{g.items.length} 项</span>
          </div>
          <div className="dm-dgrid">
            {g.items.map((s) => (
              <button
                key={s.name}
                className={`dm-dt${s.live ? '' : ' soon'}`}
                onClick={() =>
                  s.to ? go(s.to) : toast(s.live ? `演示版：${s.name}的居民端页面还在做` : `${s.name}即将上线`)
                }
              >
                <span className="dm-di dm-c" style={tone(s.color)}>
                  <s.icon size={21} strokeWidth={1.7} />
                </span>
                {s.name}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="dm-dpad" />
      <div className="dm-dfoot">
        <button className="dm-who" onClick={() => go('/demo/mine')}>
          {home ? <span className="dm-av">{initial(home.name)}</span> : <i className="sk dm-av" />}
          <span>
            {home ? <b>{home.name}</b> : <i className="sk" style={{ width: 56, height: 16, marginBottom: 4 }} />}
            <small>积分 1,280 · 我的</small>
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
