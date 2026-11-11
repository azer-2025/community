import { ChevronDown, ClipboardList, ShieldCheck, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { BASE, type Brief, getAll, getRecommend } from '../api';
import { PolicyCard, rise } from '../parts';

const ALL = '全部';

/** 为我推荐（B3-46）：按授权的信息比对出的三组；切到「全部政策」看全部上架的，按主题筛。 */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'all' ? 'all' : 'mine';
  return (
    <div className="r-page po-page">
      <NavBar
        title="惠民政策"
        right={
          <Link to={`${BASE}/apply`} className="po-icon" aria-label="我的申请">
            <ClipboardList size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll po-scroll">
        <div className="po-seg" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mine'}
            onClick={() => setParams({}, { replace: true })}
          >
            为我推荐
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            onClick={() => setParams({ tab: 'all' }, { replace: true })}
          >
            全部政策
          </button>
          <i className={`po-seg-thumb ${tab}`} />
        </div>
        {tab === 'mine' ? <Mine /> : <AllPolicies />}
      </div>
    </div>
  );
}

function Mine() {
  const [data, reload, error] = useLoad(getRecommend);
  const [more, setMore] = useState(false);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const g = data.groups;
  const fit = g.符合.length;
  const later = g.可能符合.length + g.缺信息.length;
  const s1 = 2;
  const s2 = s1 + g.符合.length + 1;
  const s3 = s2 + g.可能符合.length + 1;
  return (
    <>
      <div className="po-hero po-in" style={rise(0)}>
        <Sparkles className="po-hero-deco" size={120} strokeWidth={1.1} />
        {data.authorized === 0 ? (
          <>
            <small>帮您找能领的补贴</small>
            <h2>勾几项信息，逐条帮您比对</h2>
            <p>年龄、户籍、参保、家里有没有老人孩子……只用来比对政策，随时可以撤回。</p>
            <Link to={`${BASE}/consent`} className="po-hero-btn">
              <ShieldCheck size={18} />
              开始授权
            </Link>
          </>
        ) : (
          <>
            <small>按您授权的 {data.authorized} 项信息比对</small>
            <div className="po-hero-n">
              <b>{fit}</b>
              <span>条政策条件对上了</span>
            </div>
            <p>{later ? `还有 ${later} 条，再补点信息就能判断` : '能比对的都比对过了'}</p>
            <Link to={`${BASE}/consent`} className="po-hero-btn">
              <ShieldCheck size={18} />
              授权管理
            </Link>
          </>
        )}
      </div>
      {data.authorized > 0 && data.top_missing.length > 0 && (
        <Link
          to={`${BASE}/consent?f=${encodeURIComponent(data.top_missing[0])}`}
          className="po-tip po-in"
          style={rise(1)}
        >
          补上「{data.top_missing.join('」「')}」，能多判断几条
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

function AllPolicies() {
  const [data, reload, error] = useLoad(getAll);
  const [topic, setTopic] = useState(ALL);
  const topics = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of data?.items ?? []) n.set(p.topic, (n.get(p.topic) ?? 0) + 1);
    return [ALL, ...[...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)];
  }, [data]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const shown = topic === ALL ? data.items : data.items.filter((p) => p.topic === topic);
  return (
    <>
      <div className="po-chips">
        {topics.map((t) => (
          <button type="button" key={t} className={t === topic ? 'on' : ''} onClick={() => setTopic(t)}>
            {t}
          </button>
        ))}
      </div>
      <p className="po-count">共 {shown.length} 条，社区从政府官网整理，每条都附原文</p>
      <div className="po-list" key={topic}>
        {shown.map((p, k) => (
          <PolicyCard key={p.code} p={p} i={k} />
        ))}
      </div>
    </>
  );
}
