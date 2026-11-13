import {
  ArrowUp,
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
  Link,
  Megaphone,
  Menu,
  MessageCircle,
  Mic,
  Package,
  Paperclip,
  Plus,
  RotateCcw,
  Share,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, type RefObject, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { PhotoPicker, type PhotoPickerState, usePhotoPicker } from '../components';
import { useDrawer } from '../shell/drawer/Drawer';
import { type DemoTicket, demoApi } from './api';
import { useHome } from './DemoApp';
import { FeedbackSheet } from './Feedback';
import { GREET, type OptionCard, REPAIR_DRAFT, type Reply, replyFor, SUGGESTIONS } from './script';
import { BUTLER, greeting, menuShows, shortTime, TONE, tone, useToast } from './ui';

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
  const drawer = useDrawer();
  const [plus, setPlus] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const [bad, setBad] = useState<{ question: string; answer: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const { home, reload } = useHome();
  /** 报修照片（A3-22）：对话里发的照片马上开始传，确认卡片上还能再拍、删 */
  const repairPhotos = usePhotoPicker(6);
  /** 输入框：点首页的管家形象时让它聚焦，键盘起来直接说 */
  const input = useRef<HTMLInputElement>(null);
  /** 有要办的事（报修在处理、快递待取）时菜单按钮上带个点，事情在抽屉「通知」里 */
  const todo = !!home && (home.open_tickets > 0 || home.parcels.length > 0);

  const patch = (id: number, fn: (m: Msg) => Msg) => setMsgs((list) => list.map((m) => (m.id === id ? fn(m) : m)));

  // 新消息、打字过程中都贴着底部；还没开聊时首页从顶上看起
  useEffect(() => {
    const el = scroller.current;
    if (el && msgs.length > 0) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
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

  const send = (text: string, photo?: Attached) => {
    const words = text.trim() || (photo ? '卫生间吊顶在滴水，怎么办' : '');
    if (!words) return;
    setMsgs((list) => [...list, { id: nextId(), role: 'me', text: words, photo: photo?.url }]);
    if (photo) repairPhotos.add([photo.file]).catch((e) => toast(e instanceof Error ? e.message : String(e)));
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

  /** 点首页的问候卡片：管家先打招呼，输入框升上来并聚焦，直接开始问答。
   *  先同步渲染一遍让输入框不再 inert，再在同一次点击里聚焦（iOS 只在用户点击当下才肯弹键盘） */
  const start = () => {
    flushSync(() => speak(GREET));
    input.current?.focus();
  };

  const cancel = (id: number) => patch(id, (m) => (m.role === 'confirm' ? { ...m, state: 'cancelled' } : m));

  return (
    <div className="dm-page">
      <div className="dm-edge" />
      <div className="dm-top">
        <button className="dm-cb dm-glass" aria-label="菜单" onClick={drawer.open}>
          <Menu size={22} strokeWidth={1.7} />
          {todo && <span className="dm-cb-dot" />}
        </button>
        {msgs.length === 0 && home && home.notices.length > 0 && (
          <NoticeBar notices={home.notices} open={drawer.open} />
        )}
        <button className="dm-cb dm-glass" aria-label="更多" onClick={() => setMore((v) => !v)}>
          <Ellipsis size={22} strokeWidth={1.7} />
        </button>
      </div>
      <MoreMenu
        open={more}
        close={() => setMore(false)}
        restart={() => {
          setMsgs([]);
          repairPhotos.clear();
          setMore(false);
        }}
      />

      <div className={`dm-scroll${msgs.length === 0 ? ' home' : ''}`} ref={scroller}>
        {msgs.length === 0 ? (
          <Welcome onStart={start} onSend={(t) => send(t)} />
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
              />
            ))}
          </div>
        )}
      </div>

      <Composer idle={msgs.length === 0} plus={plus} setPlus={setPlus} onSend={send} inputRef={input} />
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
 * 首页（D-139、D-141、D-143）：整页一片淡淡的晨光底，正中管家形象（浮着、身后一圈光），下面问候、一条大输入条，
 * 再下面「试试这样说」四张卡片（点了直接问；运营后台没下发的服务不出）。点管家或输入条：管家先打招呼、底部输入框升上来，直接开始问答。
 * 服务入口在底部「服务」，通知在顶栏中间一条，要办的事在抽屉「通知」里。
 */
function Welcome({ onStart, onSend }: { onStart: () => void; onSend: (text: string) => void }) {
  const { home } = useHome();
  return (
    <div className="dm-welcome">
      <div className="dm-aura" aria-hidden />
      <button className="dm-stage" aria-label="和澍智管家聊聊" onClick={onStart}>
        <span className="dm-halo" />
        <img className="dm-stage-bot" src={BUTLER} alt="" draggable={false} />
        <span className="dm-floor" />
      </button>
      {home ? (
        <h1 className="dm-hi">
          {greeting()}，<em>{home.name}</em>
        </h1>
      ) : (
        // 名字还没读回来：和首屏骨架（index.html、Skeleton.tsx）同一个位置、同样大小，读回来原地换成内容
        <i className="sk dm-hi-sk" role="status" aria-label="加载中" />
      )}
      <p className="dm-sub">我是澍智管家，家里的事说一句就办好</p>
      <button className="dm-ask" onClick={onStart}>
        <Sparkles size={18} strokeWidth={2} className="dm-ask-spark" />
        <span>和管家说一句话就能办事…</span>
        <i>
          <Mic size={19} strokeWidth={2.2} />
        </i>
      </button>
      <Prompts onSend={onSend} />
    </div>
  );
}

/** 「试试这样说」卡片的颜色（跟着图标走） */
const TRY_TINT: Record<keyof typeof CHIP_ICON, string> = {
  camera: '#ff7a45',
  package: '#c2853a',
  broom: '#14a3a3',
  coins: '#e2a400',
  images: '#ef6c9c',
  water: '#2d9cdb',
  users: '#20a35a',
};

/** 试试这样说：点了直接问；运营后台没下发的服务不出。菜单还没读回来画同样四张卡的骨架，读失败就不出 */
function Prompts({ onSend }: { onSend: (text: string) => void }) {
  const { menu } = useHome();
  const chips = SUGGESTIONS.filter((q) => menuShows(menu, q.service)).slice(0, 4);
  if (menu && chips.length === 0) return null;
  if (menu && 'error' in menu) return null;
  return (
    <section className="dm-try">
      <h2>试试这样说</h2>
      <div className="dm-try-g">
        {menu
          ? chips.map((q, i) => {
              const Icon = CHIP_ICON[q.icon];
              return (
                <button
                  key={q.label}
                  className="dm-try-c"
                  style={{ '--c': TRY_TINT[q.icon], '--i': i } as React.CSSProperties}
                  onClick={() => onSend(q.text)}
                >
                  <span className="dm-try-i">
                    <Icon size={20} strokeWidth={1.9} />
                  </span>
                  <span className="dm-try-t">
                    <b>{q.label}</b>
                    <small>{q.text}</small>
                  </span>
                </button>
              );
            })
          : [0, 1, 2, 3].map((i) => (
              <span key={i} className="dm-try-c" role="status" aria-label="加载中">
                <i className="sk dm-try-i" />
                <span className="dm-try-t" style={{ gap: 7 }}>
                  <i className="sk" style={{ width: 56, height: 14 }} />
                  <i className="sk" style={{ width: '88%', height: 11 }} />
                </span>
              </span>
            ))}
      </div>
    </section>
  );
}

/** 顶栏中间的通知：社区通知、活动的第一条，点了拉开抽屉看全部 */
function NoticeBar({ notices, open }: { notices: { id: number; title: string }[]; open: () => void }) {
  return (
    <button className="dm-notice dm-glass" onClick={open}>
      <Megaphone size={16} strokeWidth={1.8} />
      <b>{notices[0].title}</b>
      {notices.length > 1 && <span>{notices.length}</span>}
    </button>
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
  photos,
  onConfirm,
  onCancel,
  onShare,
  onBad,
}: {
  m: Msg;
  onCard: (c: OptionCard) => void;
  photos: PhotoPickerState;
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
          {(m.state === 'ask' || m.state === 'sending') && (
            <div className="dm-confirm-photos">
              <span>照片（选填）</span>
              <PhotoPicker picker={photos} hint="拍清楚漏水的地方，师傅好带工具，最多 6 张" />
            </div>
          )}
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

/** 输入框上带的一张照片：原文件（发出去后传到报修照片）和本地预览 */
interface Attached {
  file: File;
  url: string;
}

const CHIP_ICON = {
  camera: Camera,
  water: Droplets,
  users: Users,
  images: Images,
  package: Package,
  coins: HandCoins,
  broom: BrushCleaning,
};

function Composer({
  idle,
  plus,
  setPlus,
  onSend,
  inputRef,
}: {
  /** 首页上（还没开聊）收在下面：问候卡片就是入口；点卡片时输入框照样能先聚焦，键盘和输入框一起起来 */
  idle: boolean;
  plus: boolean;
  setPlus: (v: boolean) => void;
  onSend: (text: string, photo?: Attached) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Attached>();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const toast = useToast();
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

      <div className={`dm-dock${idle ? ' idle' : ''}`} inert={idle}>
        {!photo && <Prompts onSend={onSend} />}
        {photo && (
          <div className="dm-attach">
            <img src={photo.url} alt="" />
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
            ref={inputRef}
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
