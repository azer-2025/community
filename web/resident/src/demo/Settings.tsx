import {
  AudioLines,
  Bell,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Database,
  Flag,
  Globe,
  Home,
  Inbox,
  Info,
  LifeBuoy,
  LogOut,
  Pencil,
  Phone,
  ShieldCheck,
  Smile,
  Sun,
  Type,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tokenStore } from '../api/client';
import { AppleChipGroup } from '../components';
import { type AppLang, useAppLanguage } from '../i18n';
import { useHome } from './DemoApp';
import { FeedbackForm } from './Feedback';
import { initial, useToast } from './ui';

/** 收起动画放完再卸载；和 .dm-set 的 transition 一致 */
const CLOSE_MS = 460;
const NOTIFY_KEY = 'hys-demo-notify';
const NOTIFY_ITEMS = [
  { key: 'tickets', label: '工单进度', sub: '派单、上门、完工时告诉你' },
  { key: 'parcels', label: '快递到件', sub: '驿站入库后发取件码' },
  { key: 'notices', label: '社区通知和活动', sub: '停水停电、社区活动' },
  { key: 'medication', label: '用药提醒', sub: '到点提醒家里老人吃药' },
] as const;

type Pane = 'main' | 'notify' | 'about' | 'feedback';

/**
 * 设置（照 ChatGPT iOS 的设置页）：从底部升起盖住整页，灰底白色分组，右上角玻璃关闭按钮；
 * 通知、关于在面板里往右推进去。能用的：大字模式、儿童模式入口、通知开关（只存在这台手机上）、退出登录；
 * 还没接的点了照实说。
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
            <Main open={setPane} close={dismiss} />
          </div>
        </div>
        <SubPane title="通知" open={pane === 'notify'} back={() => setPane('main')}>
          <Notify />
        </SubPane>
        <SubPane title="关于" open={pane === 'about'} back={() => setPane('main')}>
          <About />
        </SubPane>
        <SubPane title="反馈问题" open={pane === 'feedback'} back={() => setPane('main')}>
          {/* 每次打开都是一张新表单；提交后退回设置首页 */}
          {pane === 'feedback' && <FeedbackForm entry="settings" onDone={() => setPane('main')} />}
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

function Main({ open, close }: { open: (p: Pane) => void; close: () => void }) {
  const { home, big, setBig } = useHome();
  const { lang, setLang } = useAppLanguage();
  const toast = useToast();
  const nav = useNavigate();
  const members = home?.album.members.length ?? 0;
  const go = (to: string) => {
    close();
    nav(to);
  };
  const logout = () => {
    tokenStore.clear();
    location.reload();
  };
  return (
    <>
      <div className="dm-set-me">
        <button className="dm-set-av" aria-label="换头像" onClick={() => toast('演示版：换头像还没接入')}>
          {home ? initial(home.name) : ''}
          <span>
            <Pencil size={13} />
          </span>
        </button>
        <b>{home?.name ?? ' '}</b>
        <small>{home?.house ?? ' '}</small>
      </div>

      <div className="dm-set-promo">
        <div>
          <b>积分与会员</b>
          <small>查看 AI 用量、会员额度和充值</small>
        </div>
        <button className="dm-btn dm-btn-s" onClick={() => go('/points')}>
          查明细
        </button>
      </div>

      <Group title="账户">
        <Item icon={<Phone size={20} />} label="手机号" value={home?.phone ?? ''} right={<span />} />
        <Item icon={<Home size={20} />} label="我的房屋" value={home?.house ?? ''} right={<span />} />
        <Item
          icon={<Users size={20} />}
          label="家人"
          value={members ? `${members} 人` : ''}
          onClick={() => toast('演示版：邀请、移除家人还没接入')}
        />
      </Group>

      <Group title="显示">
        <Item
          icon={<Sun size={20} />}
          label="外观"
          value="浅色"
          right={<ChevronsUpDown size={16} className="dm-si-c" />}
          onClick={() => toast('演示版：深色模式还没做')}
        />
        <Item
          icon={<Type size={20} />}
          label="大字模式"
          onClick={() => setBig(!big)}
          right={<span className={`dm-sw${big ? ' on' : ''}`} />}
        />
        <div className="dm-si dm-si-lang">
          <span className="dm-si-ic">
            <Globe size={20} />
          </span>
          <span className="dm-si-l">语言</span>
          <div data-i18n-skip>
            <AppleChipGroup<AppLang>
              variant="track"
              ariaLabel="选择语言 / Language"
              value={lang}
              onChange={(next) => {
                void setLang(next);
              }}
              options={[
                { value: 'zh-CN', label: '中文' },
                { value: 'en-US', label: 'English' },
              ]}
            />
          </div>
        </div>
      </Group>

      <Group title="应用设置">
        <Item icon={<Inbox size={20} />} label="消息" onClick={() => go('/demo/inbox/')} />
        <Item icon={<Bell size={20} />} label="通知" onClick={() => open('notify')} />
        <Item icon={<AudioLines size={20} />} label="语音" onClick={() => toast('演示版：语音对话还没接入')} />
        <Item icon={<Smile size={20} />} label="儿童模式" onClick={() => go('/s/study/')} />
        <Item
          icon={<ShieldCheck size={20} />}
          label="隐私与授权"
          onClick={() => toast('演示版：授权管家用哪些信息，在第 3 周做（B3-44）')}
        />
        <Item
          icon={<Database size={20} />}
          label="数据控制"
          onClick={() => toast('演示版：导出、删除我的数据还没接入')}
        />
      </Group>

      <Group title="获取帮助">
        <Item icon={<Flag size={20} />} label="反馈问题" onClick={() => open('feedback')} />
        <Item icon={<LifeBuoy size={20} />} label="帮助中心" onClick={() => toast('演示版：帮助中心还没接入')} />
        <Item icon={<Info size={20} />} label="关于" onClick={() => open('about')} />
      </Group>

      <Group>
        <Item icon={<LogOut size={20} />} label="退出登录" danger onClick={logout} />
      </Group>
      <div className="dm-set-foot">澍智管家 · 演示版</div>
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
      <p className="dm-set-note">演示版：开关只记在这台手机上。消息会走公众号模板消息和短信，接好后按这里的开关发。</p>
    </>
  );
}

function About() {
  return (
    <>
      <div className="dm-set-about">
        <div className="dm-logo">澍</div>
        <b>澍智管家</b>
        <small>汉阳澍数字社区 · 演示版</small>
      </div>
      <Group>
        <Item icon={<Info size={20} />} label="版本" value="0.7 演示" right={<span />} />
        <Item icon={<ShieldCheck size={20} />} label="数据" value="演示数据" right={<span />} />
      </Group>
      <p className="dm-set-note">
        这是给外人看的演示：报修、工单进度、家庭相册、快递、惠民政策是测试服务器上的真实数据；生活助手的服务、下单和订单、意见反馈连着运营平台；对话回复是预设剧本。
      </p>
    </>
  );
}
