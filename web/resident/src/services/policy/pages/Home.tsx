import { ChevronDown, ClipboardList, RefreshCw, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { AppleChipGroup } from '../../../components/AppleChipGroup';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSlidingSeg } from '../../bills/BillsUi';
import { BASE, type Brief, getAll, getRecommend } from '../api';
import { PolicyCard, rise } from '../parts';

const ALL = '全部';
const SK_KEYS = ['s1', 's2', 's3'] as const;
const TAB_OPTIONS = [
  { value: 'mine', label: '为我推荐' },
  { value: 'all', label: '全部政策' },
] as const;

/** 政务大厅 / 惠民政策：顶部极简汇总柔灰卡 + 液态玻璃分段切换 + 纯白苹果政策卡 */
export default function Home({ title = '惠民政策' }: { title?: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: 'mine' | 'all' = (params.get('tab') ?? (title === '政务大厅' ? 'all' : 'mine')) === 'all' ? 'all' : 'mine';
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [refreshTick, setRefreshTick] = useState(0);

  const switchTab = (next: 'mine' | 'all') => {
    if (next === tab) return;
    setTabDir(next === 'all' ? 'is-fwd' : 'is-back');
    setParams({ tab: next }, { replace: true });
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'consent',
      label: '授权管理',
      icon: <ShieldCheck size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/consent`),
    },
    {
      key: 'apply',
      label: '我的申请',
      icon: <ClipboardList size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/apply`),
    },
    {
      key: 'refresh',
      label: '刷新匹配',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => setRefreshTick((n) => n + 1),
    },
  ];

  return (
    <div className="r-page bl-page po-page">
      <BillsHeader title={title} right={<BillsGlassMenu items={menuItems} />} />
      <div className="r-scroll po-scroll is-home">
        <TopSummary refreshTick={refreshTick} />

        <div className="po-seg-wrap">
          <BillsSlidingSeg options={TAB_OPTIONS} value={tab} onChange={switchTab} ariaLabel="政策视图" />
        </div>

        <div key={tab} className={`po-pane ${tabDir}`}>
          {tab === 'mine' ? <Mine refreshTick={refreshTick} /> : <AllPolicies refreshTick={refreshTick} />}
        </div>
      </div>
    </div>
  );
}

function TopSummary({ refreshTick }: { refreshTick: number }) {
  const [data] = useLoad(getRecommend, [refreshTick], true);
  const fit = data?.groups.符合.length ?? 0;
  const maybe = (data?.groups.可能符合.length ?? 0) + (data?.groups.缺信息.length ?? 0);
  const auth = data?.authorized ?? 0;

  return (
    <section className="po-summary po-in" style={rise(0)} aria-label="资格核验与快捷入口">
      <div className="po-summary-top">
        {!data ? (
          <div className="po-summary-stat">
            <Sk w={96} h={32} r={8} />
            <Sk w={160} h={14} r={5} />
          </div>
        ) : auth === 0 ? (
          <div className="po-summary-stat">
            <h2>看看能领哪些补贴</h2>
            <p>勾选几项基础信息，逐条帮你比对适用政策</p>
          </div>
        ) : (
          <div className="po-summary-stat">
            <div className="po-summary-num">
              <b>{fit}</b>
              <span>项政策条件对上</span>
            </div>
            <p>
              已授权 {auth} 项信息{maybe > 0 ? ` · 另有 ${maybe} 项待补充` : ' · 已全部比对'}
            </p>
          </div>
        )}
      </div>

      <div className="po-summary-actions">
        <Link to={`${BASE}/consent`} className="po-quick-pill is-primary">
          <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />
          <span>{auth > 0 ? '授权管理' : '开始授权'}</span>
        </Link>
        <Link to={`${BASE}/apply`} className="po-quick-pill">
          <ClipboardList size={16} strokeWidth={2} aria-hidden="true" />
          <span>我的申请</span>
        </Link>
      </div>
    </section>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="po-list">
      {SK_KEYS.map((k) => (
        <div key={k} className="po-item">
          <div className="po-item-top">
            <Sk w={52} h={22} r={999} />
            <Sk w={64} h={16} r={6} />
          </div>
          <Sk w="82%" h={18} r={6} />
          <Sk w="60%" h={14} r={5} />
        </div>
      ))}
    </Skeleton>
  );
}

function Mine({ refreshTick }: { refreshTick: number }) {
  const [data, reload, error] = useLoad(getRecommend, [refreshTick], true);
  const [more, setMore] = useState(false);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <ListSkeleton />;
  const g = data.groups;
  const s1 = 1;
  const s2 = s1 + g.符合.length + 1;
  const s3 = s2 + g.可能符合.length + 1;
  return (
    <>
      {data.authorized > 0 && data.top_missing.length > 0 && (
        <Link
          to={`${BASE}/consent?f=${encodeURIComponent(data.top_missing[0])}`}
          className="po-missing po-in"
          style={rise(0)}
        >
          <Sparkles size={16} strokeWidth={2} className="po-missing-ic" aria-hidden="true" />
          <div>补上「{data.top_missing.join('」「')}」，能多判断几条</div>
          <span>去补充</span>
        </Link>
      )}
      <Group title="条件对上了" items={g.符合} sub="按您授权的信息，结构化条件都满足" start={s1} />
      <Group title="可能符合" items={g.可能符合} sub="已经对上一部分，还差几项信息" start={s2} />
      <Group title="缺信息" items={g.缺信息} sub="补上信息才能判断" start={s3} />
      {g.请自己确认.length > 0 && (
        <>
          <button type="button" className="po-more" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            <span>还有 {g.请自己确认.length} 条需对照原文确认</span>
            <ChevronDown size={17} className={more ? 'up' : ''} />
          </button>
          {more && <List items={g.请自己确认} start={0} />}
        </>
      )}
      {data.not_matched > 0 && (
        <p className="po-foot-note">另有 {data.not_matched} 条按当前信息不符合，可在「全部政策」查看。</p>
      )}
      <p className="po-foot-note">结果仅供参考，具体以办理窗口审核为准。</p>
    </>
  );
}

function Group({ title, sub, items, start }: { title: string; sub: string; items: Brief[]; start: number }) {
  if (!items.length) return null;
  return (
    <section className="po-group">
      <div className="po-sec po-in" style={rise(start)}>
        <h3>
          {title} <em>{items.length}</em>
        </h3>
        <small>{sub}</small>
      </div>
      <List items={items} start={start + 1} />
    </section>
  );
}

function List({ items, start, showStatus = false }: { items: Brief[]; start: number; showStatus?: boolean }) {
  return (
    <div className="po-list">
      {items.map((p, k) => (
        <PolicyCard key={p.code} p={p} i={start + k} showStatus={showStatus} />
      ))}
    </div>
  );
}

function AllPolicies({ refreshTick }: { refreshTick: number }) {
  const [data, reload, error] = useLoad(getAll, [refreshTick], true);
  const [topic, setTopic] = useState(ALL);
  const [query, setQuery] = useState('');
  const topics = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of data?.items ?? []) n.set(p.topic, (n.get(p.topic) ?? 0) + 1);
    return [ALL, ...[...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)];
  }, [data]);
  const shown = useMemo(() => {
    const list = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((p) => {
      if (topic !== ALL && p.topic !== topic) return false;
      if (q && !`${p.name} ${p.summary} ${p.topic} ${p.region}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, topic, query]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <ListSkeleton />;
  return (
    <>
      <div className="po-search">
        <Search size={16} strokeWidth={2} aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="搜索政策名称、补贴或地区…"
          aria-label="搜索全部政策"
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" className="po-search-x" aria-label="清空搜索" onClick={() => setQuery('')}>
            <X size={13} strokeWidth={2.4} aria-hidden="true" />
          </button>
        )}
      </div>
      <AppleChipGroup layout="scroll" ariaLabel="按主题筛选" options={topics} value={topic} onChange={setTopic} />
      <p className="po-count">共 {shown.length} 条政策，每条均附政府官网原文</p>
      <div className="po-list" key={`${topic}:${query}`}>
        {shown.map((p, k) => (
          <PolicyCard key={p.code} p={p} i={k} showStatus />
        ))}
      </div>
    </>
  );
}
