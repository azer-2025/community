import {
  AlertTriangle,
  CalendarClock,
  CalendarPlus,
  Megaphone,
  MessageSquareText,
  Pin,
  RefreshCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AppleChipGroup, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import {
  type BillBarSegment,
  BillsGlassMenu,
  BillsHeader,
  type BillsMenuItem,
  BillsProportionBar,
  billColorAt,
} from '../../bills/BillsUi';
import '../../bills/bills.css';
import { BASE, getNotices, type Notice } from '../api';
import '../notices-list.css';
import { isAlertNotice, readPinnedIds, writePinnedIds } from '../notices-pin';
import { agoText, timeParts } from '../parts';

type Tab = 'all' | 'notice' | 'activity';
const TAB_ORDER: Tab[] = ['all', 'notice', 'activity'];
const METER_SLOTS = ['m0', 'm1', 'm2', 'm3', 'm4'] as const;
const SK_KEYS = ['s1', 's2', 's3', 's4'] as const;

function noticeCategory(n: Notice): { label: string; bg: string; fg: string; tagCls: string } {
  const alert = isAlertNotice(n);
  if (n.kind === 'activity') return { label: '社区活动', bg: '#DBEAFE', fg: '#1D4ED8', tagCls: 'is-blue' };
  if (alert === 'urgent') return { label: '重要提醒', bg: '#FFE4E6', fg: '#BE123C', tagCls: 'is-red' };
  if (alert === 'warn') return { label: '维护通知', bg: '#FFEDD5', fg: '#C2410C', tagCls: 'is-orange' };
  if (n.pinned) return { label: '置顶公告', bg: '#FEF3C7', fg: '#B45309', tagCls: 'is-orange' };
  return { label: '社区公告', bg: '#F4F4F5', fg: '#3F3F46', tagCls: '' };
}

function buildSegments(list: Notice[]): BillBarSegment[] {
  if (list.length === 0) return [];
  const map = new Map<string, number>();
  for (const n of list) {
    const k = noticeCategory(n).label;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, count], i) => ({
      key: label,
      label,
      pct: (count / list.length) * 100,
      color: billColorAt(i),
    }));
}

function NoticeRow({
  n,
  userPinned,
  index,
  onTogglePin,
}: {
  n: Notice;
  userPinned: boolean;
  index: number;
  onTogglePin: (id: number) => void;
}) {
  const alert = isAlertNotice(n);
  const cat = noticeCategory(n);
  const activity = n.kind === 'activity';
  const d = n.start_at ? timeParts(n.start_at) : null;
  const past = n.end_at ? new Date(n.end_at) < new Date() : false;
  const isPinned = userPinned || n.pinned;

  const Icon = activity ? CalendarClock : alert ? AlertTriangle : n.pinned ? Pin : Megaphone;
  const shortTag = past
    ? '已结束'
    : activity
      ? '活动'
      : alert === 'urgent'
        ? '重要'
        : alert === 'warn'
          ? '维护'
          : isPinned
            ? '置顶'
            : '公告';

  const summary = activity && d ? `${d.month}月${d.day}日 ${d.time}${n.place ? ` · ${n.place}` : ''}` : n.summary;
  const ratio = activity && n.capacity > 0 ? Math.min(1, n.signup_count / n.capacity) : 0;
  const filled = ratio >= 1 ? 5 : ratio > 0 ? Math.max(1, Math.round(ratio * 5)) : 0;

  return (
    <li className="gnl-item gnl-in" style={{ '--i': index } as CSSProperties}>
      <div className={`gnl-row${past ? ' is-past' : ''}`}>
        <div className="gnl-row-main">
          <Link to={`${BASE}/notices/${n.id}`} className="gnl-link">
            <span className="gnl-av" style={{ background: cat.bg, color: cat.fg }} aria-hidden="true">
              <Icon size={19} strokeWidth={2} />
            </span>
            <div className="gnl-meta">
              <span className="gnl-title-line">
                <b>{n.title}</b>
                {n.new && <i className="gnl-new-dot" aria-hidden="true" />}
              </span>
              {summary && <span className="gnl-sum">{summary}</span>}
              <span className="gnl-time">
                <time dateTime={n.created_at}>{agoText(n.created_at)}</time>
                {activity && !past && (
                  <>
                    <span>·</span>
                    <span>
                      {n.capacity > 0
                        ? `已报 ${n.signup_count}/${n.capacity} 人`
                        : n.signup_count > 0
                          ? `已报 ${n.signup_count} 人`
                          : '不限名额'}
                    </span>
                  </>
                )}
              </span>
            </div>
          </Link>
          <div className="gnl-right">
            <span className={`gnl-tag ${past ? '' : cat.tagCls}`}>{shortTag}</span>
            <button
              type="button"
              className={`gnl-pin${isPinned ? ' is-on' : ''}`}
              aria-pressed={userPinned}
              aria-label={userPinned ? '取消钉选' : '钉选到顶部'}
              onClick={() => onTogglePin(n.id)}
            >
              <Pin size={13} strokeWidth={2.2} fill={isPinned ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          </div>
        </div>
        {activity && n.capacity > 0 && !past && (
          <div className="gnl-meter" aria-hidden="true">
            {METER_SLOTS.map((k, idx) => (
              <i key={k} className={idx < filled ? (ratio >= 1 ? 'is-full' : 'is-on') : ''} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

/** 物业公告：1:1 对齐生活缴费纯白苹果风（单列一横条一横条分组展示 + 8 色比例条 + 3 段滑动胶囊 + 原生柔灰搜索栏） */
export default function Notices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: Tab = tabParam === 'notice' || tabParam === 'activity' ? tabParam : 'all';
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [query, setQuery] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [newOnly, setNewOnly] = useState(false);
  const [userPins, setUserPins] = useState<number[]>(readPinnedIds);

  const [rows, reload, error] = useLoad(
    async () => {
      const [notices, activities] = await Promise.all([getNotices('notice'), getNotices('activity')]);
      const map = new Map<number, Notice>();
      for (const item of [...notices, ...activities]) map.set(item.id, item);
      return [...map.values()];
    },
    [],
    true,
  );

  const togglePin = (id: number) => {
    setUserPins((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      writePinnedIds(next);
      return next;
    });
    navigator.vibrate?.(8);
  };

  const onTab = (next: Tab) => {
    if (next === tab) return;
    setTabDir(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 'is-fwd' : 'is-back');
    setParams(next === 'all' ? {} : { tab: next }, { replace: true });
  };

  const allRows = rows ?? [];
  const noticeCount = useMemo(() => allRows.filter((n) => n.kind === 'notice').length, [allRows]);
  const actCount = useMemo(() => allRows.filter((n) => n.kind === 'activity').length, [allRows]);

  const tabRows = useMemo(() => allRows.filter((n) => tab === 'all' || n.kind === tab), [allRows, tab]);
  const newCount = useMemo(() => tabRows.filter((n) => n.new).length, [tabRows]);
  const segments = useMemo(() => buildSegments(tabRows), [tabRows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tabRows.filter((n) => {
      if (pinnedOnly && !userPins.includes(n.id) && !n.pinned) return false;
      if (newOnly && !n.new) return false;
      if (q && !`${n.title} ${n.summary} ${n.place}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.sort((a, b) => {
      const ua = userPins.includes(a.id) ? 1 : 0;
      const ub = userPins.includes(b.id) ? 1 : 0;
      if (ua !== ub) return ub - ua;
      const pa = a.pinned ? 1 : 0;
      const pb = b.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [tabRows, pinnedOnly, newOnly, query, userPins]);

  const pinnedList = useMemo(() => filtered.filter((n) => userPins.includes(n.id) || n.pinned), [filtered, userPins]);
  const normalList = useMemo(() => filtered.filter((n) => !userPins.includes(n.id) && !n.pinned), [filtered, userPins]);
  const hasActiveFilter = pinnedOnly || newOnly || Boolean(query.trim());

  const menuItems: BillsMenuItem[] = [
    {
      key: 'pinned',
      label: pinnedOnly ? '显示全部公告' : '仅看已钉选 / 置顶',
      icon: <Pin size={16} />,
      onClick: () => setPinnedOnly((v) => !v),
    },
    {
      key: 'new',
      label: newOnly ? '取消「仅看最新」' : '仅看近期新公告',
      icon: <Sparkles size={16} />,
      onClick: () => setNewOnly((v) => !v),
    },
    {
      key: 'reload',
      label: '刷新列表',
      icon: <RefreshCcw size={16} />,
      onClick: reload,
    },
    {
      key: 'plan',
      label: '去家庭规划',
      icon: <CalendarPlus size={16} />,
      dividerBefore: true,
      onClick: () => navigate('/s/family-plan/'),
    },
    {
      key: 'gov',
      label: '问政策 / 社区报事',
      icon: <MessageSquareText size={16} />,
      onClick: () => navigate(BASE),
    },
  ];

  return (
    <div className="r-page bl-page gnl-page">
      <BillsHeader title="物业公告" right={<BillsGlassMenu items={menuItems} ariaLabel="公告筛选与更多" />} />

      <div className="gnl-scroll">
        {/* 纯白大数字概览 */}
        <section className="gnl-hero gnl-in" style={{ '--i': 0 } as CSSProperties}>
          <span className="gnl-hero-eyebrow">
            {tab === 'all' ? '全部公告与活动' : tab === 'notice' ? '物业公告' : '社区活动'}
          </span>
          <div className="gnl-hero-num">
            <b>{tabRows.length}</b>
            <span>条</span>
          </div>
          <p className="gnl-hero-sub">
            {newCount > 0
              ? `其中 ${newCount} 条为近期新发布`
              : pinnedList.length > 0 && !hasActiveFilter
                ? `已置顶 ${pinnedList.length} 条重要通知`
                : '物业通知与社区活动会第一时间同步到这里'}
          </p>
        </section>

        {/* 8 色分类比例条 */}
        <div className="gnl-in" style={{ '--i': 1 } as CSSProperties}>
          <BillsProportionBar
            title="内容分布"
            valueText={`${tabRows.length} 条`}
            segments={segments}
            emptyText="暂无公告记录"
          />
        </div>

        {/* 3 段滑动胶囊 */}
        <div className="gnl-in" style={{ '--i': 2 } as CSSProperties}>
          <AppleChipGroup<Tab>
            ariaLabel="公告分类"
            variant="track"
            fullWidth
            value={tab}
            onChange={onTab}
            options={[
              { value: 'all', label: '全部', badge: allRows.length || undefined },
              { value: 'notice', label: '公告', badge: noticeCount || undefined },
              { value: 'activity', label: '活动', badge: actCount || undefined },
            ]}
          />
        </div>

        {/* Apple 原生柔灰圆角搜索栏 */}
        <div className="gnl-search gnl-in" style={{ '--i': 3 } as CSSProperties}>
          <Search size={16} strokeWidth={2.2} className="gnl-search-ic" aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="搜索公告标题、内容或地点…"
            aria-label="搜索公告或活动"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="gnl-search-x" aria-label="清空搜索" onClick={() => setQuery('')}>
              <X size={13} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
        </div>

        {(pinnedOnly || newOnly) && (
          <div className="gnl-filters">
            {pinnedOnly && (
              <button type="button" className="gnl-fchip" onClick={() => setPinnedOnly(false)}>
                已钉选 / 置顶 <X size={12} aria-hidden="true" />
              </button>
            )}
            {newOnly && (
              <button type="button" className="gnl-fchip" onClick={() => setNewOnly(false)}>
                近期最新 <X size={12} aria-hidden="true" />
              </button>
            )}
            <span className="gnl-fcount">共 {filtered.length} 条</span>
          </div>
        )}

        {/* 单列横条列表 */}
        <div key={tab} className={`gnl-body ${tabDir}`}>
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !rows ? (
            <Skeleton className="gnl-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {SK_KEYS.map((k) => (
                <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Sk w={42} h={42} r="50%" />
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <Sk w="66%" h={15} r={6} />
                    <Sk w="44%" h={12} r={5} />
                  </div>
                  <Sk w={40} h={22} r={11} />
                </div>
              ))}
            </Skeleton>
          ) : filtered.length === 0 ? (
            <div className="gnl-empty">
              <span className="gnl-empty-ic" aria-hidden="true">
                <Megaphone size={24} strokeWidth={1.8} />
              </span>
              <b>
                {hasActiveFilter ? '没有找到匹配的公告' : tab === 'activity' ? '最近没有社区活动' : '还没有物业公告'}
              </b>
              <small>{hasActiveFilter ? '试试换个关键词或清除筛选条件' : '有新通知时会第一时间推送到这里'}</small>
              {hasActiveFilter && (
                <button
                  type="button"
                  className="gnl-empty-btn"
                  onClick={() => {
                    setQuery('');
                    setPinnedOnly(false);
                    setNewOnly(false);
                  }}
                >
                  清除筛选
                </button>
              )}
            </div>
          ) : (
            <>
              {pinnedList.length > 0 && (
                <section className="gnl-group" aria-label="置顶公告">
                  <div className="gnl-group-head">
                    <h3>置顶</h3>
                    <span>{pinnedList.length} 条</span>
                  </div>
                  <ul className="gnl-card">
                    {pinnedList.map((n, i) => (
                      <NoticeRow
                        key={n.id}
                        n={n}
                        index={i}
                        userPinned={userPins.includes(n.id)}
                        onTogglePin={togglePin}
                      />
                    ))}
                  </ul>
                </section>
              )}

              {normalList.length > 0 && (
                <section className="gnl-group" aria-label="最新动态">
                  {pinnedList.length > 0 && (
                    <div className="gnl-group-head">
                      <h3>全部动态</h3>
                      <span>{normalList.length} 条</span>
                    </div>
                  )}
                  <ul className="gnl-card">
                    {normalList.map((n, i) => (
                      <NoticeRow
                        key={n.id}
                        n={n}
                        index={i}
                        userPinned={userPins.includes(n.id)}
                        onTogglePin={togglePin}
                      />
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
