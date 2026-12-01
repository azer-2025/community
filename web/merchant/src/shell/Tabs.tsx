import {
  BadgeCheck,
  ChevronRight,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Megaphone,
  Settings,
  Sparkles,
  Store,
  User,
  Users,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api/client';
import { menuShows } from '../api/menu';
import { Imports, Today } from './Analysis';
import { countOf, fen, trend } from './board';
import { useHome } from './home';
import { LargeTitle } from './Layout';
import { Onboarding } from './Onboarding';
import { type BizItem, bizFor, initial, TONE, tone, useToast } from './ui';

const TABS = [
  { to: '/', icon: Sparkles, label: '首页', end: true },
  { to: '/biz', icon: LayoutGrid, label: '经营' },
  { to: '/community', icon: Users, label: '社区' },
  { to: '/mine', icon: User, label: '我的' },
];

/**
 * 底部菜单：和居民端一样只有一份，挂在导航栈上（Stack.tsx），切页时选中底色滑到新位置。
 * home：在 AI 店长（对话页）上，跟着抽屉右移变淡、键盘起来时收下去（app.css 的 .dm-tabs.home）。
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

/* ---------------- 经营：今天的接单数据 + 商户端全部功能（照居民端「服务」），顶上分类条跟着滚动高亮 ---------------- */

export function Biz() {
  const nav = useNavigate();
  const toast = useToast();
  const { me, owner, menu, reloadMenu } = useHome();
  const groups = bizFor(me.user.role, menu);
  /** 分类条：第一个是「今天」的数据，后面是功能分组 */
  const cats = ['今天', ...groups.map((g) => g.name)];
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  const [stuck, setStuck] = useState(false);
  const open = (s: BizItem) => (s.to ? nav(s.to) : toast(`${s.name}即将上线`));

  const sections = () => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-cat]') ?? [])];
  /** 分类条吸顶后的上沿、下沿 */
  const pinned = () => {
    const el = scroller.current;
    const b = bar.current;
    if (!el || !b) return { top: 0, bottom: 0 };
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
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) k = cats.length - 1;
    setCur(k);
  };
  const jump = (i: number) => {
    const el = scroller.current;
    const sec = sections()[i];
    if (!el || !sec) return;
    const top = el.scrollTop + sec.getBoundingClientRect().top - pinned().bottom - 8;
    el.scrollTo({ top, behavior: 'smooth' });
  };
  useEffect(() => {
    const row = bar.current?.firstElementChild as HTMLElement | null;
    const chip = row?.children[cur] as HTMLElement | undefined;
    if (row && chip)
      row.scrollTo({ left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
  }, [cur]);

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll" ref={scroller} onScroll={onScroll}>
        <LargeTitle title="经营" />
        <div className={`dm-cats${stuck ? ' stuck' : ''}`} ref={bar}>
          <div>
            {cats.map((c, i) => (
              <button key={c} className={i === cur ? 'on' : ''} onClick={() => jump(i)}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <Today />
        <Onboarding />
        {menu && 'error' in menu && (
          <div className="dm-banner">
            功能清单没读出来：{menu.error}
            <button className="dm-link" onClick={reloadMenu}>
              重试
            </button>
          </div>
        )}
        {!menu && <p className="dm-svs-end">正在读功能清单…</p>}
        {menu && 'off' in menu && groups.length === 0 && <p className="dm-svs-end">社区还没给本店开通功能</p>}
        {groups.map((g) => (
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
        {owner && <Imports storeId={me.merchant.store_list[0]?.id} />}
        <p className="dm-svs-end">灰色的功能还没上线</p>
      </div>
    </div>
  );
}

/* ---------------- 我的 ---------------- */

/** 我的：店铺和账号在顶上，下面是四个数（点了直接去办）、今日营业额卡、常用入口和设置 */
export function Mine() {
  const { me, shop, owner, board, openSettings, menu, reloadMenu } = useHome();
  const shows = (key: string) => menuShows(menu, key);
  const nav = useNavigate();
  const toast = useToast();
  const [drafts, setDrafts] = useState<number | null>(null);
  const [draftsError, setDraftsError] = useState('');
  useEffect(() => {
    if (!owner) return;
    api<{ total: number }>('/api/merchant/marketing/contents?size=1').then(
      (r) => setDrafts(r.total),
      (e: unknown) => setDraftsError(e instanceof ApiError ? e.message : String(e)),
    );
  }, [owner]);

  const fresh = board ? countOf(board, 'new') : undefined;
  const stats: { label: string; value: string | undefined; go: () => void; hot?: boolean }[] = [
    { label: '今日订单', value: board ? String(board.stats.orders) : undefined, go: () => nav('/orders') },
    { label: '待接单', value: fresh === undefined ? undefined : String(fresh), hot: !!fresh, go: () => nav('/orders') },
    owner
      ? {
          label: '营销文案',
          value: draftsError ? '–' : drafts === null ? undefined : String(drafts),
          go: () => nav('/marketing'),
        }
      : {
          label: '备货中',
          value: board ? String(countOf(board, 'making')) : undefined,
          go: () => nav('/orders'),
        },
    {
      label: '门店',
      value: String(me.merchant.store_list.length),
      // 店长去「门店与店员」改营业时间、电话、暂停营业；店员只看自己那家
      go: () => {
        const s = me.merchant.store_list[0];
        if (owner) nav('/stores');
        else if (s) toast(`${s.name} · ${s.address}${s.hours ? ` · ${s.hours}` : ''}`);
      },
    },
  ];

  /** 常用入口：运营端停发的不出（D-139），营销内容、销售数据只给店长 */
  const entries = [
    shows('orders') && (
      <Row
        key="orders"
        icon={<ClipboardList size={18} />}
        color={TONE.blue}
        title="接单管理"
        value={fresh ? `${fresh} 单待接` : ''}
        dot={!!fresh}
        onClick={() => nav('/orders')}
      />
    ),
    shows('biz_report') && (
      <Row
        key="report"
        icon={<FileText size={18} />}
        color={TONE.teal}
        title="经营报告"
        value=""
        onClick={() => nav('/report')}
      />
    ),
    owner && shows('marketing') && (
      <Row
        key="marketing"
        icon={<Megaphone size={18} />}
        color={TONE.orange}
        title="营销内容"
        value=""
        onClick={() => nav('/marketing')}
      />
    ),
    owner && shows('sales') && (
      <Row
        key="sales"
        icon={<FileSpreadsheet size={18} />}
        color={TONE.green}
        title="销售数据"
        value=""
        onClick={() => nav('/sales')}
      />
    ),
  ].filter(Boolean);

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <div className="dm-me-head">
          <span className="dm-me-av">{initial(shop)}</span>
          <div className="dm-me-who">
            <b>{shop}</b>
            <small>
              {me.user.name || me.user.phone} · {me.user.role_name}
              <span className="dm-me-tag">
                <BadgeCheck size={13} strokeWidth={2.2} />
                {me.merchant.status_name}
              </span>
            </small>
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
        {draftsError && <div className="dm-banner dm-me-err">营销文案没读出来：{draftsError}</div>}

        <div className="dm-me-pts">
          <div className="dm-me-pts-h">
            <small>今日营业额 · 周边好店</small>
            {shows('analysis') && (
              <button onClick={() => nav('/analysis')}>
                分析
                <ChevronRight size={14} />
              </button>
            )}
          </div>
          <div className="dm-me-pts-n">
            <b>{board ? fen(board.stats.revenue_fen) : '–'}</b>
            <span>{board ? `${board.stats.orders} 单，客单价 ${fen(board.stats.avg_fen)}` : ''}</span>
          </div>
          <div className="dm-me-pts-bar">
            <i />
          </div>
          <div className="dm-me-pts-f">
            <span>{board ? trend(board.stats.vs_yesterday) : ''}</span>
            {shows('biz_report') && <button onClick={() => nav('/report')}>看日报</button>}
          </div>
        </div>

        {menu && 'error' in menu && (
          <div className="dm-banner dm-mt">
            功能清单没读出来：{menu.error}
            <button className="dm-link" onClick={reloadMenu}>
              重试
            </button>
          </div>
        )}
        {entries.length > 0 && <div className="dm-group dm-mt">{entries}</div>}

        <div className="dm-group dm-mt">
          {me.merchant.store_list.map((s) => (
            <Row
              key={s.id}
              icon={<Store size={18} />}
              color={TONE.brown}
              title={s.name}
              value={s.hours}
              onClick={() => toast(`${s.address}${s.hours ? ` · ${s.hours}` : ''}`)}
            />
          ))}
          <Row icon={<Settings size={18} />} color={TONE.gray} title="设置与反馈" value="" onClick={openSettings} />
        </div>
      </div>
    </div>
  );
}
