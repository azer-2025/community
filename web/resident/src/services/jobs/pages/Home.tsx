import { ClipboardList, FileText, MessagesSquare, Search, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getJobs, getMeta, getResume } from '../api';
import { JobCard, rise } from '../parts';

/** 首页：我的简历和模拟面试入口、写字楼企业的岗位（按分类筛、搜索）。 */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const cat = params.get('c') ?? '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [query, setQuery] = useState(q);
  const [meta] = useLoad(getMeta);
  const [resume] = useLoad(getResume);
  const [jobs, reload, error] = useLoad(() => getJobs(cat, query), [cat, query]);

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (c: string) => setParams(c ? { c } : {}, { replace: true });

  return (
    <div className="r-page jb-page">
      <NavBar
        title="求职"
        right={
          <Link to={`${BASE}/apply`} className="jb-icon" aria-label="我的投递">
            <ClipboardList size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll jb-scroll flat">
        <div className="jb-hero jb-in" style={rise(0)}>
          <small>汉阳澍写字楼 · 家门口的工作</small>
          <h2>{resume?.content ? '简历准备好了，去投递吧' : '先写份简历，AI 帮您改'}</h2>
          <p>楼里企业的招聘都在这里；不会写简历、怕面试，AI 陪您练。</p>
          <div className="jb-hero-row">
            <Link to={`${BASE}/resume`} className="jb-hero-btn solid">
              <FileText size={17} />
              {resume?.content ? '我的简历' : '写简历'}
            </Link>
            <Link to={`${BASE}/interview`} className="jb-hero-btn">
              <MessagesSquare size={17} />
              模拟面试
            </Link>
          </div>
        </div>

        <label className="jb-search jb-in" style={rise(1)}>
          <Search size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜岗位或公司" maxLength={20} />
        </label>
        <div className="jb-chips scroll">
          <button type="button" aria-pressed={!cat} onClick={() => pick('')}>
            全部
          </button>
          {!meta && <CategorySkeleton />}
          {meta?.categories.map((c) => (
            <button key={c} type="button" aria-pressed={cat === c} onClick={() => pick(c)}>
              {c}
            </button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !jobs ? (
          <JobsSkeleton />
        ) : jobs.items.length === 0 ? (
          <div className="jb-empty jb-in">
            <span>
              <Send size={28} strokeWidth={1.6} />
            </span>
            <b>{cat || query ? '没找到合适的岗位' : '暂时还没有招聘'}</b>
            <p>{cat || query ? '换个分类或关键词试试。' : '写字楼企业发布招聘后会出现在这里。'}</p>
          </div>
        ) : (
          <>
            <p className="jb-count">共 {jobs.items.length} 个岗位</p>
            <div className="jb-list">
              {jobs.items.map((j, k) => (
                <JobCard key={j.id} job={j} i={k} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 岗位还没回来：头卡、搜索、分类照常，下面「共几个岗位」一小条和四张岗位卡（岗位名、薪资、公司、学历经验福利标签、箭头） */
function JobsSkeleton() {
  return (
    <Skeleton>
      <Sk w={72} h={13} className="jb-sk-count" />
      <div className="jb-list">
        {[
          [44, 40, 2],
          [88, 70, 3],
          [72, 44, 3],
          [72, 56, 2],
        ].map(([t, s, n], i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的四张卡
          <div key={i} className="jb-card">
            <span className="jb-card-top">
              <Sk w={t} h={17} style={{ margin: '3px 0' }} />
              <Sk w={s} h={17} className="jb-sk-red" style={{ margin: '3px 0' }} />
            </span>
            <span className="jb-meta">
              <Sk w={170} h={13} />
            </span>
            <span className="jb-meta">
              <Sk w={44} h={22} className="jb-sk-gray" />
              <Sk w={84} h={22} className="jb-sk-gray" />
              {Array.from({ length: n - 1 }, (_, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定的福利标签
                <Sk key={k} w={58} h={22} className="jb-sk-t" />
              ))}
              <Sk w={17} h={17} r={4} className="jb-go" />
            </span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 分类还没回来：「全部」照常，后面几个分类胶囊 */
function CategorySkeleton() {
  return (
    <Skeleton className="jb-sk-chips">
      {[84, 84, 84, 70].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的分类胶囊
        <Sk key={i} w={w} h={38} r={19} className="jb-sk-chip" />
      ))}
    </Skeleton>
  );
}
