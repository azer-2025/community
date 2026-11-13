import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Info,
  LifeBuoy,
  LogOut,
  Phone,
  ShieldCheck,
  Store,
  UserRound,
  X,
} from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { type NotifyKey, putNotify } from '../api/merchant';
import { APP_FEEDBACK_TAGS, sendFeedback } from '../api/shop';
import { useSession } from '../session';
import { useHome } from './home';
import { initial, useToast } from './ui';
import './biz.css';

/** 收起动画放完再卸载；和 .dm-set 的 transition 一致 */
const CLOSE_MS = 460;
const NOTIFY_ITEMS: { key: NotifyKey; label: string; sub: string; owner?: boolean }[] = [
  { key: 'orders', label: '新订单', sub: '居民下单时商户端响一声、手机震一下' },
  { key: 'reviews', label: '差评', sub: '收到 3 星及以下的评价时发短信' },
  { key: 'report', label: '经营日报', sub: '每天 8 点推前一天的日报时发短信', owner: true },
  { key: 'review', label: '审核结果', sub: '入驻申请通过、驳回时发短信', owner: true },
];

type Pane = 'main' | 'notify' | 'help' | 'about';

/**
 * 设置：和居民端一样从底部升起盖住整页，灰底白色分组，右上角玻璃关闭按钮；通知、关于往右推进去。
 * 通知开关存在中台（每个账号自己的，换手机一样）；帮助与反馈交给运营方的反馈工单（D-225）。
 */
export default function Settings({ onClose }: { onClose: () => void }) {
  const [shown, setShown] = useState(false);
  const [pane, setPane] = useState<Pane>('main');
  const [dy, setDy] = useState(0);
  const drag = useRef<{ y: number; t: number; v: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);
  const dismiss = () => {
    setShown(false);
    setDy(0);
    window.setTimeout(onClose, CLOSE_MS);
  };

  // 列表滚在顶上时往下拉，整个面板跟手下来，松手按距离、速度决定关不关
  const down = (e: RPointerEvent) => {
    if ((scroller.current?.scrollTop ?? 0) > 0 || pane !== 'main') return;
    drag.current = { y: e.clientY, t: e.timeStamp, v: 0 };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const next = Math.max(0, e.clientY - d.y);
    if (next > 6 && !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId))
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    d.v = (next - dy) / Math.max(1, e.timeStamp - d.t);
    d.t = e.timeStamp;
    setDy(next);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && (dy > 150 || d.v > 0.6)) dismiss();
    else setDy(0);
  };

  return (
    <>
      <button aria-label="关闭设置" className={`dm-dim dm-dim-set${shown ? ' on' : ''}`} onClick={dismiss} />
      <div
        className={`dm-set${shown ? ' on' : ''}${drag.current ? ' drag' : ''}`}
        style={shown && dy ? { transform: `translateY(${dy}px)` } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        role="dialog"
        aria-label="设置"
      >
        <div className={`dm-set-pane main${pane === 'main' ? '' : ' away'}`} inert={pane !== 'main'}>
          <button className="dm-cb dm-glass dm-set-x" aria-label="关闭" onClick={dismiss}>
            <X size={22} strokeWidth={1.8} />
          </button>
          <div className="dm-set-scroll" ref={scroller}>
            <Main open={setPane} />
          </div>
        </div>
        <SubPane title="通知" open={pane === 'notify'} back={() => setPane('main')}>
          <Notify />
        </SubPane>
        <SubPane title="帮助与反馈" open={pane === 'help'} back={() => setPane('main')}>
          <Help back={() => setPane('main')} />
        </SubPane>
        <SubPane title="关于" open={pane === 'about'} back={() => setPane('main')}>
          <About />
        </SubPane>
      </div>
    </>
  );
}

function SubPane({
  title,
  open,
  back,
  children,
}: {
  title: string;
  open: boolean;
  back: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`dm-set-pane sub${open ? ' in' : ''}`} inert={!open}>
      <div className="dm-set-nav">
        <button className="dm-cb dm-glass dm-cb-s" aria-label="返回" onClick={back}>
          <ChevronLeft size={24} strokeWidth={1.8} />
        </button>
        <b>{title}</b>
      </div>
      <div className="dm-set-scroll">{children}</div>
    </div>
  );
}

function Item({
  icon,
  label,
  value,
  onClick,
  right,
  danger,
}: {
  icon: ReactNode;
  label: string;
  value?: ReactNode;
  onClick?: () => void;
  right?: ReactNode;
  danger?: boolean;
}) {
  return (
    <button className={`dm-si${danger ? ' danger' : ''}`} onClick={onClick}>
      <span className="dm-si-i">{icon}</span>
      <span className="dm-si-l">{label}</span>
      {value !== undefined && <span className="dm-si-v">{value}</span>}
      {right ?? (danger ? null : <ChevronRight size={18} className="dm-si-c" />)}
    </button>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      {title && <div className="dm-sg-t">{title}</div>}
      <div className="dm-sg">{children}</div>
    </>
  );
}

function Main({ open }: { open: (p: Pane) => void }) {
  const { me, shop } = useHome();
  const { logout } = useSession();
  return (
    <>
      <div className="dm-set-me">
        <span className="dm-set-av">{initial(shop)}</span>
        <b>{shop}</b>
        <small>
          {me.merchant.category} · {me.merchant.status_name}
        </small>
      </div>

      <Group title="账号">
        <Item icon={<UserRound size={20} />} label="姓名" value={me.user.name || '—'} right={<span />} />
        <Item icon={<Phone size={20} />} label="手机号" value={me.user.phone} right={<span />} />
        <Item icon={<ShieldCheck size={20} />} label="角色" value={me.user.role_name} right={<span />} />
      </Group>

      <Group title="门店">
        {me.merchant.store_list.map((s) => (
          <Item key={s.id} icon={<Store size={20} />} label={s.name} value={s.hours} right={<span />} />
        ))}
      </Group>

      <Group title="应用设置">
        <Item icon={<Bell size={20} />} label="通知" onClick={() => open('notify')} />
        <Item icon={<LifeBuoy size={20} />} label="帮助与反馈" onClick={() => open('help')} />
        <Item icon={<Info size={20} />} label="关于" onClick={() => open('about')} />
      </Group>

      <Group>
        <Item icon={<LogOut size={20} />} label="退出登录" danger onClick={logout} />
      </Group>
      <div className="dm-set-foot">汉阳澍社区 · 商户端</div>
    </>
  );
}

/** 通知开关：点了先改页面，中台没存上就改回去、说原因 */
function Notify() {
  const { me, setMe } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const owner = me.user.role === 'owner';
  const flip = async (key: NotifyKey) => {
    if (busy) return;
    setBusy(true);
    const want = !me.user.notify[key];
    try {
      const notify = await putNotify({ [key]: want });
      setMe({ ...me, user: { ...me.user, notify } });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '没存上，稍后再试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Group title="提醒我">
        {NOTIFY_ITEMS.filter((n) => owner || !n.owner).map((n) => (
          <button
            key={n.key}
            className="dm-si dm-si-2"
            onClick={() => flip(n.key)}
            aria-pressed={me.user.notify[n.key]}
          >
            <span className="dm-si-l">
              {n.label}
              <small>{n.sub}</small>
            </span>
            <span className={`dm-sw${me.user.notify[n.key] ? ' on' : ''}`} />
          </button>
        ))}
      </Group>
      <p className="dm-set-note">开关存在账号上，换手机登录也一样。短信在短信服务商签约前只记录、不真发。</p>
    </>
  );
}

/** 常见问题：都是商户端现在真能做的事，照着页面上的名字写 */
const FAQ: { q: string; a: string }[] = [
  {
    q: '居民下了单我怎么知道？',
    a: '首页每 15 秒看一次新订单，来了会弹一句、响一声、手机震一下；在「设置 → 通知」能关掉。',
  },
  {
    q: 'AI 店长写的东西会自己发出去吗？',
    a: '不会。评价回复、营销文案、店内通知都是草稿，在答复下面画成卡片，你点「确认回复」「确认」「发送」才发出去。',
  },
  {
    q: '经营报告里的营业额是怎么算的？',
    a: '周边好店的订单加上你在「销售数据」导入、手工录的收银数据；美团收银、银豹、饿了么订单、微信和支付宝账单都能导。',
  },
  {
    q: '店员能做什么？',
    a: '店员只看自己门店的订单、报告、商品和评价，能接单、回复社区里的评论，改不了商品、券和设置。',
  },
  {
    q: '怎么让 AI 店长别做某件事？',
    a: '在「技能」里把那个技能关掉：首页不出它的按钮，AI 店长也不再用它。只有店长能开关。',
  },
  { q: '拍商品认错了怎么办？', a: '拍完会先填进「加商品」，名字、分类、价格都能改，你点「加上」才存。' },
];

function Help({ back }: { back: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(null);
  const [tag, setTag] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await sendFeedback(tag, text);
      toast('收到了，运营方会尽快处理');
      setTag('');
      setText('');
      back();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '没交上去，稍后再试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Group title="常见问题">
        {FAQ.map((f, i) => (
          <button key={f.q} className="dm-si dm-si-2 mc-faq" onClick={() => setOpen(open === i ? null : i)}>
            <span className="dm-si-l">
              {f.q}
              {open === i && <small>{f.a}</small>}
            </span>
            <ChevronRight size={18} className={`dm-si-c${open === i ? ' down' : ''}`} />
          </button>
        ))}
      </Group>
      <Group title="告诉我们">
        <div className="mc-help">
          <div className="mc-fb-rs">
            {APP_FEEDBACK_TAGS.map((t) => (
              <button key={t} className={t === tag ? 'on' : ''} onClick={() => setTag(t)}>
                {t}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            maxLength={500}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            placeholder="遇到了什么、想要什么，写清楚一点我们好处理"
          />
          <button className="dm-btn" disabled={!tag || !text.trim() || busy} onClick={send}>
            {busy ? '交上去…' : '提交'}
          </button>
        </div>
      </Group>
      <p className="dm-set-note">提交后交给汉阳澍社区运营方处理。</p>
    </>
  );
}

function About() {
  return (
    <>
      <div className="dm-set-about">
        <div className="dm-logo">澍</div>
        <b>汉阳澍商户端</b>
        <small>AI 店长</small>
      </div>
      <p className="dm-set-note">
        订单、评价、经营报告、营销内容、销售数据、商品、优惠券、预约排号都是真实数据。AI
        店长写的回复、文案、通知都是草稿，你确认了才发出去。
      </p>
    </>
  );
}
