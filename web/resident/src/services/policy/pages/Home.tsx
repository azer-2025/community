import { ChevronDown, ChevronRight, ClipboardList, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, type Brief, getAll, getRecommend } from '../api';
import { PolicyCard, rise } from '../parts';

const ALL = '全部';
const SK_KEYS = ['s1', 's2', 's3'] as const;

/** 政务大厅 / 惠民政策：不对称 Bento 导览 + 大字文字切换 + 左金额/右详情福利凭证卡 + 全部政策即时搜索 */
export default function Home({ title = '惠民政策' }: { title?: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'all' ? 'all' : 'mine';
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [refreshTick, setRefreshTick] = useState(0);

  const switchTab = (next: 'mine' | 'all') => {
    if (next === tab) return;
    setTabDir(next === 'all' ? 'is-fwd' : 'is-back');
    setParams(next === 'all' ? { tab: 'all' } : {}, { replace: true });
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
        {/* ① 顶部不对称 Bento 导览（仅在推荐态展示，或始终置顶方便直达授权与申请） */}
        <TopBento refreshTick={refreshTick} />

        {/* ② 左对齐大号编辑感文字切换 */}
        <div className="po-etabs" role="tablist" aria-label="政策视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mine'}
            className={`po-etab${tab === 'mine' ? ' is-on' : ''}`}
            onClick={() => switchTab('mine')}
          >
            为我推荐
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            className={`po-etab${tab === 'all' ? ' is-on' : ''}`}
            onClick={() => switchTab('all')}
          >
            全部政策
          </button>
        </div>

        <div key={tab} className={`po-pane ${tabDir}`}>
          {tab === 'mine' ? <Mine refreshTick={refreshTick} /> : <AllPolicies refreshTick={refreshTick} />}
        </div>
      </div>
    </div>
  );
}

function TopBento({ refreshTick }: { refreshTick: number }) {
  const [data] = useLoad(getRecommend, [refreshTick]);
  const fit = data?.groups.符合.length ?? 0;
  const maybe = (data?.groups.可能符合.length ?? 0) + (data?.groups.缺信息.length ?? 0);
  const total = Math.max(1, fit + maybe);
  const auth = data?.authorized ?? 0;

  return (
    <section className="po-bento po-in" style={rise(0)} aria-label="资格核验与快捷入口">
      <Link to={`${BASE}/consent`} className="po-bento-main">
        <span className={`po-bento-kicker${auth > 0 ? ' is-ok' : ''}`}>
          <ShieldCheck size={12} strokeWidth={2.4} aria-hidden="true" />
          {!data ? '加载中' : auth > 0 ? `已授权 ${auth} 项` : '资格核验'}
        </span>
        {!data ? (
          <Sk w={84} h={34} r={8} />
        ) : auth === 0 ? (
          <>
            <h2 className="po-bento-title">看看能领哪些补贴</h2>
            <p className="po-bento-sub">勾几项信息，逐条帮您比对</p>
            <span className="po-bento-cta">
              开始授权 <ChevronRight size={13} strokeWidth={2.5} aria-hidden="true" />
            </span>
          </>
        ) : (
          <>
            <div className="po-bento-num">
              <b>{fit}</b>
              <span>条对上</span>
            </div>
            <p className="po-bento-sub">{maybe > 0 ? `另有 ${maybe} 条待补充判断` : '能比对的都比对过了'}</p>
            <div className="po-bento-bar" aria-hidden="true">
              {fit > 0 && <i className="is-fit" style={{ width: `${(fit / total) * 100}%` }} />}
              {maybe > 0 && <i className="is-maybe" style={{ width: `${(maybe / total) * 100}%` }} />}
            </div>
          </>
        )}
      </Link>

      <div className="po-bento-stack">
        <Link to={`${BASE}/consent`} className="po-bento-tile">
          <span className="po-bento-ic is-blue" aria-hidden="true">
            <ShieldCheck size={17} strokeWidth={2.2} />
          </span>
          <div className="po-bento-tile-tx">
            <b>授权管理</b>
            <small>{auth > 0 ? `已填 ${auth} 项信息` : '随时可撤回'}</small>
          </div>
        </Link>
        <Link to={`${BASE}/apply`} className="po-bento-tile">
          <span className="po-bento-ic is-orange" aria-hidden="true">
            <ClipboardList size={17} strokeWidth={2.2} />
          </span>
          <div className="po-bento-tile-tx">
            <b>我的申请</b>
            <small>办理进度与提醒</small>
          </div>
        </Link>
      </div>
    </section>
  );
}

function VoucherSkeleton() {
  return (
    <Skeleton className="po-list">
      {SK_KEYS.map((k) => (
        <div key={k} className="po-voucher">
          <span className="po-stub">
            <Sk w={52} h={18} r={6} />
            <Sk w={36} h={11} r={4} />
          </span>
          <span className="po-vbody">
            <Sk w="78%" h={16} r={6} />
            <Sk w="56%" h={13} r={5} />
            <Sk w="34%" h={11} r={4} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

function Mine({ refreshTick }: { refreshTick: number }) {
  const [data, reload, error] = useLoad(getRecommend, [refreshTick]);
  const [more, setMore] = useState(false);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <VoucherSkeleton />;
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
          <div>补上「{data.top_missing.join('」「')}」，能多判断几条</div>
          <span>去补</span>
        </Link>
      )}
      <Group title="条件对上了" items={g.符合} sub="按您授权的信息，结构化条件都满足" start={s1} />
      <Group title="可能符合" items={g.可能符合} sub="已经对上一部分，还差几项信息" start={s2} />
      <Group title="缺信息" items={g.缺信息} sub="补上信息才能判断" start={s3} />
      {g.请自己确认.length > 0 && (
        <>
          <button type="button" className="po-more" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            还有 {g.请自己确认.length} 条的条件要自己对照原文
            <ChevronDown size={18} className={more ? 'up' : ''} />
          </button>
          {more && <List items={g.请自己确认} start={0} />}
        </>
      )}
      {data.not_matched > 0 && (
        <p className="po-foot-note">另有 {data.not_matched} 条按您的信息不符合，在「全部政策」里能看到。</p>
      )}
      <p className="po-foot-note">结果只是参考：原文里还有没法自动比对的条件，能不能领以办理窗口审核为准。</p>
    </>
  );
}

function Group({ title, sub, items, start }: { title: string; sub: string; items: Brief[]; start: number }) {
  if (!items.length) return null;
  return (
    <>
      <div className="po-sec po-in" style={rise(start)}>
        <h3>
          {title} <em>{items.length}</em>
        </h3>
        <small>{sub}</small>
      </div>
      <List items={items} start={start + 1} />
    </>
  );
}

function List({ items, start }: { items: Brief[]; start: number }) {
  return (
    <div className="po-list">
      {items.map((p, k) => (
        <PolicyCard key={p.code} p={p} i={start + k} />
      ))}
    </div>
  );
}

function AllPolicies({ refreshTick }: { refreshTick: number }) {
  const [data, reload, error] = useLoad(getAll, [refreshTick]);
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
  if (!data) return <VoucherSkeleton />;
  return (
    <>
      <div className="po-search">
        <Search size={16} strokeWidth={2.2} aria-hidden="true" />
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
      <div className="po-chips">
        {topics.map((t) => (
          <button type="button" key={t} className={t === topic ? 'on' : ''} onClick={() => setTopic(t)}>
            {t}
          </button>
        ))}
      </div>
      <p className="po-count">共 {shown.length} 条，社区从政府官网整理，每条都附原文</p>
      <div className="po-list" key={`${topic}:${query}`}>
        {shown.map((p, k) => (
          <PolicyCard key={p.code} p={p} i={k} />
        ))}
      </div>
    </>
  );
}
