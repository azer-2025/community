import { BadgeCheck, ChevronRight, Handshake, LayoutGrid, Plus, Settings, User, Users } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { Button, Emoji, ErrorState } from '../components';
import { getInbox } from '../services/inbox/api';
import { demoApi, LIFE_ACTIVE } from './api';
import { useHome } from './DemoApp';
import { LargeTitle, SubPage } from './Layout';
import { RepairForm, RepairProgress } from './Repair';
import { listRepairs, REPAIR_PAGE_SIZE, type RepairList, type RepairSummary } from './repair-api';
import { reduceServiceMotion, useServiceEntry } from './serviceNavigation';
import { BUTLER_HEAD, initial, menuShows, shortTime, TONE, useToast, visibleGroups, WORK_ASSISTANT } from './ui';

/** 工单页多久刷新一次：后台派单、改状态后手机上几秒内跟上 */
const POLL_MS = 4000;

/** 五格，管家在正中间（D-141）；顺序和 Stack.tsx 的 TAB_INDEX 一致 */
const TABS = [
  { to: '/demo/svc', icon: LayoutGrid, label: '服务' },
  { to: '/demo/community', icon: Users, label: '社区' },
  { to: '/demo/', icon: null, label: '管家', end: true },
  { to: '/demo/opc', icon: Handshake, label: 'OPC' },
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
        <span
          className={`dm-tab-pill${TABS[active].icon ? '' : ' off'}`}
          style={{ transform: `translateX(${active * 100}%)` }}
        />
        {TABS.map((t, i) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={`dm-tab${t.icon ? '' : ' dm-tab-ai'}${i === active ? ' on' : ''}`}
          >
            {t.icon ? (
              <t.icon size={24} strokeWidth={1.6} />
            ) : (
              <span className="dm-tab-bot">
                <img src={BUTLER_HEAD} alt="" draggable={false} />
              </span>
            )}
            {t.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

/** 「我的」里的一行：左边浅色方块里的 emoji，标题，右边灰字和箭头（或传进来的开关） */
export function Row({
  emoji,
  color,
  title,
  value,
  dot,
  onClick,
  right,
  busy,
}: {
  emoji: string;
  color: string;
  title: string;
  /** 右边的灰字；undefined 表示数据还没回来，显示一小段骨架 */
  value?: string;
  dot?: boolean;
  onClick?: () => void;
  right?: ReactNode;
  busy?: boolean;
}) {
  return (
    <button className="dm-row" aria-busy={busy || undefined} onClick={onClick}>
      <Emoji e={emoji} size={18} tile={34} color={color} />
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

/*
 * ---------------- 服务：居民端全部服务，按类别排，顶上分类条跟着滚动高亮、点了跳过去 ----------------
 * 按固定分组展示运营菜单允许的服务，工作助手单独展示。
 */

export function Services() {
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  const [stuck, setStuck] = useState(false);
  const { menu, reloadMenu } = useHome();
  const { enter, preparing } = useServiceEntry(scroller, menu);
  const groups = visibleGroups(menu);
  const showWork = menuShows(menu, WORK_ASSISTANT.key);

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
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) k = groups.length - 1;
    setCur(k);
  };
  const jump = (i: number) => {
    const el = scroller.current;
    const sec = sections()[i];
    if (!el || !sec) return;
    const top = el.scrollTop + sec.getBoundingClientRect().top - pinned().bottom - 8;
    el.scrollTo({ top, behavior: reduceServiceMotion() ? 'instant' : 'smooth' });
  };
  // 选中的分类滚到分类条中间
  useEffect(() => {
    const row = bar.current?.firstElementChild as HTMLElement | null;
    const chip = row?.children[cur] as HTMLElement | undefined;
    if (row && chip)
      row.scrollTo({
        left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2,
        behavior: reduceServiceMotion() ? 'instant' : 'smooth',
      });
  }, [cur]);

  return (
    <div className="dm-page dm-tabpage dm-services-page">
      {preparing && (
        <span className="dm-service-status" role="status">
          正在打开服务
        </span>
      )}
      <div className="dm-pscroll" ref={scroller} onScroll={onScroll}>
        <LargeTitle title="服务" />
        {menu && 'error' in menu && (
          <>
            <ErrorState message={`服务菜单暂时没连上：${menu.error}`} onRetry={reloadMenu} />
            <section className="dm-svs" aria-label="基础常驻入口">
              <div className="dm-svs-h">
                <div>
                  <b>本小区基础服务</b>
                  <small>菜单恢复前可先办理常用事项</small>
                </div>
              </div>
              <div className="dm-svg">
                <button
                  className="dm-sv"
                  aria-busy={preparing === '/demo/tickets' || undefined}
                  onClick={() => enter('/demo/tickets')}
                >
                  <Emoji e="🔧" size={26} tile={52} color={TONE.orange} className="dm-sv-i" />
                  报事报修
                </button>
                <button
                  className="dm-sv"
                  aria-busy={preparing === '/demo/elder/family' || undefined}
                  onClick={() => enter('/demo/elder/family')}
                >
                  <Emoji e="👵" size={26} tile={52} color={TONE.red} className="dm-sv-i" />
                  家庭守护
                </button>
                <button
                  className="dm-sv"
                  aria-busy={preparing === '/demo/account/family' || undefined}
                  onClick={() => enter('/demo/account/family')}
                >
                  <Emoji e="👨‍👩‍👧" size={26} tile={52} color={TONE.blue} className="dm-sv-i" />
                  我的家人
                </button>
                <button
                  className="dm-sv"
                  aria-busy={preparing === '/demo/parcels' || undefined}
                  onClick={() => enter('/demo/parcels')}
                >
                  <Emoji e="📦" size={26} tile={52} color={TONE.brown} className="dm-sv-i" />
                  快递驿站
                </button>
              </div>
            </section>
          </>
        )}
        {!menu && <ServicesSkeleton />}
        {groups.length > 0 && (
          <div className={`dm-cats${stuck ? ' stuck' : ''}`} ref={bar}>
            <div>
              {groups.map((g, i) => (
                <button key={g.name} className={i === cur ? 'on' : ''} onClick={() => jump(i)}>
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.name} data-cat={g.name} className="dm-svs" aria-label={g.name}>
            <div className="dm-svs-h">
              <h2>{g.name}</h2>
            </div>
            <div className="dm-svg">
              {g.items.map((s) => (
                <button
                  key={s.key}
                  className={`dm-sv${s.live ? '' : ' soon'}`}
                  aria-busy={s.live && preparing === s.to ? true : undefined}
                  onClick={() => (s.live ? enter(s.to) : toast(`${s.name}即将上线`))}
                >
                  <Emoji e={s.emoji} size={26} tile={52} color={s.color} className="dm-sv-i" />
                  <span>{s.name}</span>
                  {!s.live && <small>待上线</small>}
                </button>
              ))}
            </div>
          </section>
        ))}
        {showWork && (
          <section className="dm-svs dm-work-assistant" aria-label={WORK_ASSISTANT.name}>
            <Row
              emoji={WORK_ASSISTANT.emoji}
              color={WORK_ASSISTANT.color}
              title={WORK_ASSISTANT.name}
              value=""
              busy={preparing === WORK_ASSISTANT.to}
              onClick={() => enter(WORK_ASSISTANT.to)}
            />
          </section>
        )}
        {menu && 'off' in menu && groups.length === 0 && !showWork && (
          <div className="dm-empty">物业还没给这个小区开通服务</div>
        )}
      </div>
    </div>
  );
}

/** 服务菜单还没读回来：两组宫格的骨架 */
function ServicesSkeleton() {
  return (
    <div role="status" aria-label="加载中">
      {[5, 4].map((n) => (
        <div key={n} className="dm-svs">
          <div className="dm-svs-h">
            <i className="sk" style={{ width: 72, height: 20 }} />
          </div>
          <div className="dm-svg">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
              <span key={i} className="dm-sv">
                <i className="sk dm-sv-i" />
                <i className="sk" style={{ width: 48, height: 12 }} />
              </span>
            ))}
          </div>
        </div>
      ))}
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

function progressText(t: RepairSummary): string {
  if (t.status === 'pending') return `物业正在安排师傅，${shortTime(t.due_at)} 前处理`;
  if (t.status === 'assigned') return `已派给${t.worker || '维修师傅'}，${shortTime(t.due_at)} 前处理`;
  if (t.status === 'processing') return `${t.worker || '师傅'}正在处理`;
  if (t.status === 'accepting') return `${t.worker || '师傅'}已完工，等待验收`;
  if (t.status === 'done') return `${shortTime(t.finished_at)} 完工${t.worker ? ` · ${t.worker}` : ''}`;
  return '已关闭';
}

export function Tickets({ back }: { back: () => void }) {
  const [data, setData] = useState<RepairList | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'form' } | { kind: 'detail'; no: string }>({
    kind: 'list',
  });
  const [retry, setRetry] = useState(0);
  const { reload } = useHome();

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry restarts the polling request after a failure
  useEffect(() => {
    if (view.kind !== 'list') return;
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await listRepairs(tab, page);
        if (!active) return;
        setData(result);
        setError('');
      } catch (e) {
        if (active) setError(e instanceof ApiError ? e.message : String(e));
      } finally {
        pending = false;
      }
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [page, tab, view.kind, retry]);

  const showList = () => setView({ kind: 'list' });
  const switchList = (group: 'open' | 'done', nextPage = 1) => {
    if (tab === group && page === nextPage) return;
    setError('');
    setData(null);
    setPage(nextPage);
    setTab(group);
  };
  if (view.kind === 'form') {
    return (
      <RepairForm
        back={showList}
        onSubmitted={(no) => {
          switchList('open');
          setView({ kind: 'detail', no });
          reload();
        }}
      />
    );
  }
  if (view.kind === 'detail') return <RepairProgress back={showList} no={view.no} />;
  const items = data?.items ?? [];
  return (
    <SubPage title="我的报修" back={back}>
      <div className="dm-seg">
        <button
          type="button"
          className={tab === 'open' ? 'on' : ''}
          aria-pressed={tab === 'open'}
          onClick={() => switchList('open')}
        >
          进行中
        </button>
        <button
          type="button"
          className={tab === 'done' ? 'on' : ''}
          aria-pressed={tab === 'done'}
          onClick={() => switchList('done')}
        >
          已完成
        </button>
      </div>
      <div className="dm-tkl">
        <Button block onClick={() => setView({ kind: 'form' })}>
          <Plus size={18} /> 提交报修
        </Button>
        {error && <ErrorState message={error} onRetry={() => setRetry((n) => n + 1)} />}
        {!data && !error && <TicketSkeleton />}
        {data && items.length === 0 && (
          <div className="dm-empty">{tab === 'open' ? '没有进行中的报修' : '还没有结束的报修'}</div>
        )}
        {items.map((t, i) => {
          const step = stepOf(t.status);
          const big = tab === 'open' && i === 0;
          return (
            <div key={t.no} className={`dm-tk${big ? ' big' : ''}`}>
              <div className="dm-tk-h">
                <span className={`dm-st ${OPEN.includes(t.status) ? 'o' : 'g'}`}>{t.status_name}</span>
                <span className="dm-mute">{t.no}</span>
              </div>
              <b>{t.title}</b>
              <small>{progressText(t)}</small>
              {big && (
                <div className="dm-tl">
                  {STEPS.map((s, k) => (
                    <span key={s} className={`dm-tl-s${k <= step ? ' d' : ''}${k === step ? ' cur' : ''}`}>
                      {k > 0 && <i className="dm-tl-ln" />}
                      <i className="dm-tl-dot" />
                      {s}
                    </span>
                  ))}
                </div>
              )}
              <Button
                className="dm-repair-link"
                kind="ghost"
                block
                onClick={() => setView({ kind: 'detail', no: t.no })}
              >
                查看进度
              </Button>
            </div>
          );
        })}
        {tab === 'done' && (page > 1 || (data?.total ?? 0) > REPAIR_PAGE_SIZE) && (
          <div className="dm-two">
            <Button kind="ghost" disabled={page === 1} onClick={() => switchList('done', page - 1)}>
              上一页
            </Button>
            <Button
              kind="ghost"
              disabled={!data || page * REPAIR_PAGE_SIZE >= data.total}
              onClick={() => switchList('done', page + 1)}
            >
              下一页
            </Button>
          </div>
        )}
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

/** 我的：头像和房屋在顶上，下面是四个数（点了直接去办）、积分卡、常用入口和设置 */
export function Mine() {
  const { home, big, setBig, openSettings } = useHome();
  const nav = useNavigate();
  const toast = useToast();
  const [orders, setOrders] = useState<number | null>(null);
  const [ordersError, setOrdersError] = useState('');
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => {
    demoApi.lifeOrders().then(
      (r) => setOrders(r.items.filter((o) => LIFE_ACTIVE.has(o.status)).length),
      (e: unknown) => setOrdersError(e instanceof ApiError ? e.message : String(e)),
    );
    const refreshInbox = () => {
      getInbox()
        .then((r) => setUnread(r.unread))
        .catch(() => setUnread(0));
    };
    refreshInbox();
    window.addEventListener('focus', refreshInbox);
    return () => window.removeEventListener('focus', refreshInbox);
  }, []);

  const stats: { label: string; value: string | undefined; go: () => void; hot?: boolean }[] = [
    {
      label: '在办工单',
      value: home ? String(home.open_tickets) : undefined,
      hot: !!home && home.open_tickets > 0,
      go: () => nav('/demo/tickets'),
    },
    {
      label: '服务订单',
      value: ordersError ? '–' : orders === null ? undefined : String(orders),
      hot: !!orders,
      go: () => nav('/s/life/orders'),
    },
    {
      label: '我的社区',
      value: '›',
      go: () => nav('/s/community/mine'),
    },
    {
      label: '我的约',
      value: '›',
      go: () => nav('/s/community/talents/orders'),
    },
    {
      label: '我的收藏',
      value: '›',
      go: () => nav('/s/community/favorites'),
    },
    {
      label: '待取快递',
      value: home ? String(home.parcels.length) : undefined,
      hot: !!home && home.parcels.length > 0,
      go: () => nav('/demo/parcels'),
    },
    { label: '家庭照片', value: home ? String(home.album.photos) : undefined, go: () => nav('/s/album/') },
  ];

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <div className="dm-me-head">
          {home ? <span className="dm-me-av">{initial(home.name)}</span> : <i className="sk dm-me-av" />}
          <div className="dm-me-who">
            {home ? (
              <>
                <b>{home.name}</b>
                <small>
                  {home.house}
                  <span className="dm-me-tag">
                    <BadgeCheck size={13} strokeWidth={2.2} />
                    已认证住户
                  </span>
                </small>
              </>
            ) : (
              <>
                <i className="sk" style={{ width: 84, height: 22 }} />
                <i className="sk" style={{ width: 150, height: 13, marginTop: 8 }} />
              </>
            )}
          </div>
          <button className="dm-cb dm-glass dm-cb-s" aria-label="设置" onClick={openSettings}>
            <Settings size={18} />
          </button>
        </div>

        <div className="dm-me-stats">
          {stats.map((st) => (
            <button key={st.label} onClick={st.go}>
              {st.value === undefined ? (
                <i className="sk" style={{ width: 24, height: 24 }} />
              ) : (
                <b className={st.hot ? 'hot' : ''}>{st.value}</b>
              )}
              <small>{st.label}</small>
            </button>
          ))}
        </div>
        {ordersError && <div className="dm-banner dm-me-err">服务订单没读出来：{ordersError}</div>}

        <div className="dm-me-pts">
          <div className="dm-me-pts-h">
            <small>社区积分 · 演示数据</small>
            <button onClick={() => toast('演示版：积分明细还没接入')}>
              明细
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="dm-me-pts-n">
            <b>1,280</b>
            <span>可抵物业费 ¥12.80</span>
          </div>
          <div className="dm-me-pts-bar">
            <i />
          </div>
          <div className="dm-me-pts-f">
            <span>本月社区消费 ¥640，返了 ¥6.40</span>
            <button onClick={() => toast('演示版：积分抵扣还没接入')}>去抵扣</button>
          </div>
        </div>

        <div className="dm-group dm-mt">
          <Row
            emoji="📋"
            color={TONE.orange}
            title="我的工单"
            value={home && home.open_tickets > 0 ? `${home.open_tickets} 件在办` : ''}
            dot={!!home && home.open_tickets > 0}
            onClick={() => nav('/demo/tickets')}
          />
          <Row
            emoji="🧺"
            color={TONE.teal}
            title="服务订单"
            value={orders ? `${orders} 单进行中` : ''}
            onClick={() => nav('/s/life/orders')}
          />
          <Row emoji="👨‍👩‍👧" color={TONE.blue} title="我的家人" value="" onClick={() => nav('/demo/account/family')} />
          <Row emoji="💗" color={TONE.red} title="家庭守护" value="" onClick={() => nav('/demo/elder/family')} />
          <Row emoji="🔐" color={TONE.indigo} title="家庭私档" value="" onClick={() => nav('/s/vault/')} />
          <Row
            emoji="🔔"
            color={TONE.orange}
            title="消息"
            value={unread === null ? undefined : unread > 0 ? `${unread} 条未读` : ''}
            dot={!!unread && unread > 0}
            onClick={() => nav('/demo/inbox/')}
          />
          <Row
            emoji="📱"
            color={TONE.blue}
            title="居民登录 / 切换账号"
            value=""
            onClick={() => nav('/demo/account/login?next=%2Fdemo%2Fmine')}
          />
          <Row emoji="💊" color={TONE.indigo} title="用药提醒" value="" onClick={() => nav('/s/medication/')} />
        </div>

        <div className="dm-group dm-mt">
          <Row
            emoji="🔠"
            color={TONE.gray}
            title="大字模式"
            onClick={() => setBig(!big)}
            right={<span className={`dm-sw${big ? ' on' : ''}`} />}
          />
          <Row emoji="⚙️" color={TONE.gray} title="设置与反馈" value="" onClick={openSettings} />
        </div>
      </div>
    </div>
  );
}
