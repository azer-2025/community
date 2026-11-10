import {
  ChevronRight,
  ClipboardList,
  LayoutGrid,
  MessageCircle,
  Phone,
  Pill,
  Settings,
  Sparkles,
  Type,
  User,
  Users,
  WandSparkles,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { type DemoTicket, type DemoTickets, demoApi } from './api';
import { useHome } from './DemoApp';
import { LargeTitle, SubPage } from './Layout';
import { type DemoService, initial, SERVICE_GROUPS, shortTime, TONE, tone, useToast } from './ui';

/** 工单页多久刷新一次：后台派单、改状态后手机上几秒内跟上 */
const POLL_MS = 4000;

const TABS = [
  { to: '/demo/', icon: Sparkles, label: '首页', end: true },
  { to: '/demo/svc', icon: LayoutGrid, label: '服务' },
  { to: '/demo/skills', icon: WandSparkles, label: '技能' },
  { to: '/demo/community', icon: Users, label: '社区' },
  { to: '/demo/mine', icon: User, label: '我的' },
];

/**
 * 底部菜单：整个演示只有一份，挂在导航栈上（Stack.tsx），切页时不跟着页面重画，
 * 选中底色是同一块，滑到新位置（以前每页各一份，淡入淡出时两份叠着，底色一闪一跳）。
 * home：在管家（对话页）上，跟着抽屉右移变淡、键盘起来时收下去（demo.css 的 .dm-tabs.home）；
 * 其余标签页上一直在位，二级页推进来时被盖住。
 */
export function TabBar({ active, home }: { active: number; home: boolean }) {
  const cls = home ? ' home' : '';
  return (
    <>
      <div className={`dm-tabfade${cls}`} />
      <nav className={`dm-tabs dm-glass${cls}`}>
        <span className="dm-tab-pill" style={{ transform: `translateX(${active * 100}%)` }} />
        {TABS.map((t, i) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={`dm-tab${i === active ? ' on' : ''}`}>
            <t.icon size={24} strokeWidth={1.6} />
            {t.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

export function Row({
  icon,
  color,
  title,
  value,
  dot,
  onClick,
  right,
}: {
  icon: ReactNode;
  color: string;
  title: string;
  /** 右边的灰字；undefined 表示数据还没回来，显示一小段骨架 */
  value?: string;
  dot?: boolean;
  onClick?: () => void;
  right?: ReactNode;
}) {
  return (
    <button className="dm-row" onClick={onClick}>
      <span className="dm-tile dm-c" style={tone(color)}>
        {icon}
      </span>
      <span className="dm-tx">
        <b>{title}</b>
      </span>
      {right ?? (
        <span className="dm-rv">
          {dot && <span className="dm-dot" />}
          {value ?? <i className="sk dm-sk-v" />}
          <ChevronRight size={16} className="dm-chev" />
        </span>
      )}
    </button>
  );
}

/* ---------------- 服务：居民端全部服务，按类别排，顶上分类条跟着滚动高亮、点了跳过去 ---------------- */

export function Services() {
  const nav = useNavigate();
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  const [stuck, setStuck] = useState(false);
  const open = (s: DemoService) =>
    s.to ? nav(s.to) : toast(s.live ? `演示版：${s.name}的居民端页面还在做` : `${s.name}即将上线`);

  const sections = () => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-cat]') ?? [])];
  /** 分类条吸顶后的上沿、下沿（吸顶前它还在大标题下面，跳转要按吸顶后的位置算） */
  const pinned = () => {
    const el = scroller.current;
    const b = bar.current;
    if (!el || !b) return { top: 0, bottom: 0 };
    // 吸顶位置从滚动区的内边距下沿算起
    const top =
      el.getBoundingClientRect().top +
      Number.parseFloat(getComputedStyle(el).paddingTop) +
      Number.parseFloat(getComputedStyle(b).top);
    return { top, bottom: top + b.offsetHeight };
  };

  const onScroll = () => {
    const el = scroller.current;
    const b = bar.current;
    if (!el || !b) return;
    const pin = pinned();
    setStuck(b.getBoundingClientRect().top <= pin.top + 0.5);
    const line = pin.bottom + 24;
    let k = 0;
    sections().forEach((sec, i) => {
      if (sec.getBoundingClientRect().top <= line) k = i;
    });
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) k = SERVICE_GROUPS.length - 1;
    setCur(k);
  };
  const jump = (i: number) => {
    const el = scroller.current;
    const sec = sections()[i];
    if (!el || !sec) return;
    const top = el.scrollTop + sec.getBoundingClientRect().top - pinned().bottom - 8;
    el.scrollTo({ top, behavior: 'smooth' });
  };
  // 选中的分类滚到分类条中间
  useEffect(() => {
    const row = bar.current?.firstElementChild as HTMLElement | null;
    const chip = row?.children[cur] as HTMLElement | undefined;
    if (row && chip)
      row.scrollTo({ left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
  }, [cur]);

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll" ref={scroller} onScroll={onScroll}>
        <LargeTitle title="服务" />
        <div className={`dm-cats${stuck ? ' stuck' : ''}`} ref={bar}>
          <div>
            {SERVICE_GROUPS.map((g, i) => (
              <button key={g.name} className={i === cur ? 'on' : ''} onClick={() => jump(i)}>
                {g.name}
              </button>
            ))}
          </div>
        </div>
        {SERVICE_GROUPS.map((g) => (
          <section key={g.name} data-cat={g.name} className="dm-svs">
            <div className="dm-svs-h">
              <div>
                <b>{g.name}</b>
                <small>{g.desc}</small>
              </div>
              <span>{g.items.filter((s) => s.live).length} 项可用</span>
            </div>
            <div className="dm-svg">
              {g.items.map((s) => (
                <button key={s.name} className={`dm-sv${s.live ? '' : ' soon'}`} onClick={() => open(s)}>
                  <span className="dm-sv-i dm-c" style={tone(s.color)}>
                    <s.icon size={23} strokeWidth={1.7} />
                  </span>
                  {s.name}
                </button>
              ))}
            </div>
          </section>
        ))}
        <p className="dm-svs-end">灰色的是二、三期的服务，还没上线</p>
      </div>
    </div>
  );
}

/* ---------------- 工单：轮询后台，派单、改状态后跟上 ---------------- */

const STEPS = ['提交', '派单', '上门', '完工'];
function stepOf(status: string): number {
  if (status === 'pending') return 0;
  if (status === 'assigned') return 1;
  if (status === 'processing') return 2;
  return 3;
}
const OPEN = ['pending', 'assigned', 'processing', 'accepting'];

function progressText(t: DemoTicket): string {
  if (t.status === 'pending') return `物业正在安排师傅，${shortTime(t.due_at)} 前处理`;
  if (t.status === 'assigned') return `${t.worker || '师傅'}已接单，${shortTime(t.due_at)} 前处理`;
  if (t.status === 'processing') return `${t.worker || '师傅'}正在处理`;
  if (t.status === 'accepting') return `${t.worker || '师傅'}已完工，等你确认`;
  if (t.status === 'done') return `${shortTime(t.finished_at)} 完工${t.worker ? ` · ${t.worker}` : ''}`;
  return '已关闭';
}

export function Tickets({ back }: { back: () => void }) {
  const [data, setData] = useState<DemoTickets | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const nav = useNavigate();
  const toast = useToast();
  const { reload } = useHome();

  const load = useCallback(() => {
    demoApi.tickets().then(
      (d) => {
        setData(d);
        setError('');
      },
      (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)),
    );
  }, []);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      window.clearInterval(timer);
      reload();
    };
  }, [load, reload]);

  const items = (data?.items ?? []).filter((t) => (tab === 'open') === OPEN.includes(t.status));
  const openCount = (data?.items ?? []).filter((t) => OPEN.includes(t.status)).length;
  return (
    <SubPage title="我的工单" back={back}>
      <div className="dm-seg">
        <button className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>
          进行中 {openCount || ''}
        </button>
        <button className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>
          已完成
        </button>
      </div>
      {error && <div className="dm-banner">刷新失败：{error}</div>}
      <div className="dm-tkl">
        {!data && !error && <TicketSkeleton />}
        {data && items.length === 0 && (
          <div className="dm-empty">{tab === 'open' ? '没有进行中的工单，回首页拍照就能报修' : '还没有完成的工单'}</div>
        )}
        {items.map((t, i) => {
          const step = stepOf(t.status);
          const big = tab === 'open' && i === 0;
          return (
            <div key={t.id} className={`dm-tk${big ? ' big' : ''}`}>
              <div className="dm-tk-h">
                <span className={`dm-st ${OPEN.includes(t.status) ? 'o' : 'g'}`}>
                  {data?.status_labels[t.status] ?? t.status}
                </span>
                <span className="dm-mute">
                  {t.no}
                  {t.urgency !== 'normal' && ` · ${t.urgency === 'critical' ? '特急' : '紧急'}`}
                </span>
              </div>
              <b>{t.title}</b>
              <small>{progressText(t)}</small>
              {big && (
                <>
                  <div className="dm-tl">
                    {STEPS.map((s, k) => (
                      <span key={s} className={`dm-tl-s${k <= step ? ' d' : ''}${k === step ? ' cur' : ''}`}>
                        {k > 0 && <i className="dm-tl-ln" />}
                        <i className="dm-tl-dot" />
                        {s}
                      </span>
                    ))}
                  </div>
                  <div className="dm-two">
                    <button
                      className="dm-btn dm-btn-l"
                      onClick={() => toast(t.worker ? `演示版：拨打${t.worker}的电话` : '还没派师傅')}
                    >
                      <Phone size={15} />
                      联系师傅
                    </button>
                    <button className="dm-btn dm-btn-l" onClick={() => nav('/demo/')}>
                      <MessageCircle size={15} />
                      问管家
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </SubPage>
  );
}

/** 工单还没读回来：一张大卡（带进度条那种）加一张小卡的骨架 */
function TicketSkeleton() {
  return (
    <div className="dm-tk-skw" role="status" aria-label="加载中">
      {[true, false].map((big) => (
        <div key={String(big)} className={`dm-tk dm-tk-sk${big ? ' big' : ''}`}>
          <i className="sk" style={{ width: 64, height: 22 }} />
          <i className="sk" style={{ width: '56%', height: 18 }} />
          <i className="sk" style={{ width: '78%', height: 13 }} />
          {big && <i className="sk" style={{ width: '100%', height: 40, borderRadius: 14 }} />}
        </div>
      ))}
    </div>
  );
}

/* ---------------- 我的 ---------------- */

export function Mine() {
  const { home, big, setBig, openSettings } = useHome();
  const nav = useNavigate();
  const toast = useToast();
  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle
          title="我的"
          right={
            <button className="dm-cb dm-glass dm-cb-s" aria-label="设置" onClick={openSettings}>
              <Settings size={18} />
            </button>
          }
        />
        <div className="dm-prof">
          {home ? (
            <>
              <span className="dm-av dm-av-l">{initial(home.name)}</span>
              <div>
                <b>{home.name}</b>
                <small>{home.house}</small>
              </div>
            </>
          ) : (
            <>
              <i className="sk dm-av dm-av-l" />
              <div className="dm-prof-sk">
                <i className="sk" style={{ width: 84, height: 20 }} />
                <i className="sk" style={{ width: 120, height: 13 }} />
              </div>
            </>
          )}
        </div>
        <div className="dm-pts">
          <small>社区积分（演示数据）</small>
          <div className="dm-pts-n">
            <b>1,280</b>
            <span>可抵物业费 ¥12.80</span>
          </div>
          <div className="dm-pts-bar">
            <i />
          </div>
          <div className="dm-pts-meta">
            <span>本月在社区消费 ¥640，返了 ¥6.40</span>
            <span>100 积分 = ¥1</span>
          </div>
          <div className="dm-pts-act">
            <button className="w" onClick={() => toast('演示版：积分抵扣还没接入')}>
              抵物业费
            </button>
            <button className="g" onClick={() => toast('演示版：积分明细还没接入')}>
              积分明细
            </button>
          </div>
        </div>
        <div className="dm-group dm-mt">
          <Row
            icon={<ClipboardList size={18} />}
            color={TONE.orange}
            title="我的工单"
            value=""
            onClick={() => nav('/demo/tickets')}
          />
          <Row
            icon={<Users size={18} />}
            color={TONE.blue}
            title="家人"
            value=""
            onClick={() => toast('演示版：家人管理还没接入')}
          />
          <Row
            icon={<Pill size={18} />}
            color={TONE.indigo}
            title="用药提醒"
            value=""
            onClick={() => toast('演示版：用药提醒的居民端页面还在做')}
          />
          <Row
            icon={<Type size={18} />}
            color={TONE.gray}
            title="大字模式"
            onClick={() => setBig(!big)}
            right={<span className={`dm-sw${big ? ' on' : ''}`} />}
          />
        </div>
      </div>
    </div>
  );
}
