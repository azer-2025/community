import {
  ChevronRight,
  ClipboardList,
  Images,
  LayoutGrid,
  Megaphone,
  MessageCircle,
  Package,
  Phone,
  Pill,
  Plus,
  Receipt,
  Settings,
  Sparkles,
  Type,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { type DemoTicket, type DemoTickets, demoApi } from './api';
import { useHome } from './DemoApp';
import { initial, LIVE_SERVICES, shortTime, TONE, tone, useToast } from './ui';

/** 工单页多久刷新一次：后台派单、改状态后手机上几秒内跟上 */
const POLL_MS = 4000;

const TABS = [
  { to: '/demo/', icon: Sparkles, label: '管家', end: true },
  { to: '/demo/svc', icon: LayoutGrid, label: '服务' },
  { to: '/demo/tickets', icon: ClipboardList, label: '工单' },
  { to: '/demo/mine', icon: User, label: '我的' },
];

/**
 * 底部菜单：整个演示只有一份，挂在导航栈上（Stack.tsx），切页时不跟着页面重画，
 * 选中底色是同一块，滑到新位置（以前每页各一份，淡入淡出时两份叠着，底色一闪一跳）。
 * offset：跟着页面推入 / 返回一起横移的距离（px 或百分比）。
 */
export function TabBar({ active, offset, dragging }: { active: number; offset: string; dragging: boolean }) {
  const style = { transform: `translateX(${offset})`, transition: dragging ? 'none' : undefined };
  return (
    <>
      <div className="dm-tabfade" style={style} />
      <nav className="dm-tabs dm-glass" style={style}>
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

export function LargeTitle({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div className="dm-lt">
      <h1>{title}</h1>
      {right}
    </div>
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

/* ---------------- 服务 ---------------- */

export function Services() {
  const { home } = useHome();
  const nav = useNavigate();
  const toast = useToast();
  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="服务" />
        <div className="dm-sec">
          <b>我家</b>
        </div>
        <div className="dm-group">
          <Row
            icon={<Wrench size={18} />}
            color={TONE.orange}
            title="报事报修"
            value={home ? (home.open_tickets > 0 ? `${home.open_tickets} 件处理中` : '拍照就能报') : undefined}
            dot={!!home && home.open_tickets > 0}
            onClick={() => nav(home && home.open_tickets > 0 ? '/demo/tickets' : '/demo/')}
          />
          <Row
            icon={<Receipt size={18} />}
            color={TONE.green}
            title="物业缴费"
            value=""
            onClick={() => toast('演示版：缴费还没接入')}
          />
          <Row
            icon={<Package size={18} />}
            color={TONE.brown}
            title="快递驿站"
            value={home ? (home.parcels.length ? `${home.parcels.length} 件待取` : '没有待取') : undefined}
            onClick={() => nav('/demo/parcels')}
          />
          <Row
            icon={<Images size={18} />}
            color={TONE.pink}
            title="家庭相册"
            value={
              home
                ? `${home.album.photos} 张${home.album.members.length > 1 ? ` · ${home.album.members.length} 人共享` : ''}`
                : undefined
            }
            onClick={() => nav('/s/album/')}
          />
          <Row
            icon={<Megaphone size={18} />}
            color={TONE.red}
            title="通知活动"
            value={home ? `${home.notices.length} 条` : undefined}
            onClick={() => toast('演示版：通知页还在做')}
          />
        </div>
        <div className="dm-sec">
          <b>一期服务</b>
        </div>
        <div className="dm-grid">
          {LIVE_SERVICES.map((s) => (
            <button
              key={s.name}
              className="dm-gt"
              onClick={() => (s.to ? nav(s.to) : toast(`演示版：${s.name}的居民端页面还在做`))}
            >
              <span className="dm-gi dm-c" style={tone(s.color)}>
                <s.icon size={23} strokeWidth={1.7} />
              </span>
              {s.name}
            </button>
          ))}
        </div>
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

export function Tickets() {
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
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle
          title="工单"
          right={
            <button className="dm-cb dm-glass dm-cb-s" aria-label="报修" onClick={() => nav('/demo/')}>
              <Plus size={20} />
            </button>
          }
        />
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
            <div className="dm-empty">
              {tab === 'open' ? '没有进行中的工单，回管家拍照就能报修' : '还没有完成的工单'}
            </div>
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
      </div>
    </div>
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
