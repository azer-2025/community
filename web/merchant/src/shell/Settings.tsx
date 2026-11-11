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
import { useSession } from '../session';
import { useHome } from './home';
import { initial, useToast } from './ui';

/** 收起动画放完再卸载；和 .dm-set 的 transition 一致 */
const CLOSE_MS = 460;
const NOTIFY_KEY = 'hys-merchant-notify';
const NOTIFY_ITEMS = [
  { key: 'orders', label: '新订单', sub: '居民下单时响铃提醒' },
  { key: 'reviews', label: '差评', sub: '收到 3 星以下评价时告诉你' },
  { key: 'report', label: '经营日报', sub: '每天打烊后发一份' },
  { key: 'review', label: '审核结果', sub: '入驻资料、营销内容审核结果' },
] as const;

type Pane = 'main' | 'notify' | 'about';

/**
 * 设置：和居民端一样从底部升起盖住整页，灰底白色分组，右上角玻璃关闭按钮；通知、关于往右推进去。
 * 能用的：通知开关（只存在这台手机上）、退出登录；还没接的点了照实说。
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
  const toast = useToast();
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
        <Item icon={<LifeBuoy size={20} />} label="帮助与反馈" onClick={() => toast('演示版：帮助与反馈还没接入')} />
        <Item icon={<Info size={20} />} label="关于" onClick={() => open('about')} />
      </Group>

      <Group>
        <Item icon={<LogOut size={20} />} label="退出登录" danger onClick={logout} />
      </Group>
      <div className="dm-set-foot">汉阳澍社区 · 商户端</div>
    </>
  );
}

/** 只存关掉的项，没存过就是全开 */
const readNotify = (): Record<string, boolean> => JSON.parse(localStorage.getItem(NOTIFY_KEY) ?? '{}');

function Notify() {
  const [on, setOn] = useState(readNotify);
  const flip = (key: string) => {
    const next = { ...on, [key]: on[key] === false };
    setOn(next);
    localStorage.setItem(NOTIFY_KEY, JSON.stringify(next));
  };
  return (
    <>
      <Group title="提醒我">
        {NOTIFY_ITEMS.map((n) => (
          <button key={n.key} className="dm-si dm-si-2" onClick={() => flip(n.key)}>
            <span className="dm-si-l">
              {n.label}
              <small>{n.sub}</small>
            </span>
            <span className={`dm-sw${on[n.key] !== false ? ' on' : ''}`} />
          </button>
        ))}
      </Group>
      <p className="dm-set-note">开关只记在这台手机上。消息会走公众号模板消息和短信，接好后按这里的开关发。</p>
    </>
  );
}

function About() {
  return (
    <>
      <div className="dm-set-about">
        <div className="dm-logo">澍</div>
        <b>汉阳澍商户端</b>
        <small>AI 店长 · 演示版</small>
      </div>
      <p className="dm-set-note">
        登录、入驻审核、AI 营销文案、销售数据导入是真实数据；接单、经营数据、日报和对话回复还是演示数据，
        等居民端「周边好店」下单和 AI 店长智能体接好后换成真的。
      </p>
    </>
  );
}
