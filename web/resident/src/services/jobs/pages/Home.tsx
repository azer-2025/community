import { ChevronRight, ClipboardList, FileText, MessagesSquare, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppleChipGroup, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import {
  BASE,
  getIntent,
  getJobs,
  getResume,
  type Intent,
  type Job,
  KIND_LOOK,
  type PublisherKind,
  type WorkType,
} from '../api';
import { GigCard, JobCard, rise } from '../parts';

const KINDS: PublisherKind[] = ['community', 'shop', 'family', 'enterprise'];
const TYPES: [WorkType | '', string][] = [
  ['', '全部'],
  ['gig', '临时零工'],
  ['part', '兼职'],
  ['volunteer', '志愿补贴'],
  ['full', '全职'],
];
const FLEXIBLE: WorkType[] = ['gig', 'part', 'volunteer'];

/** 首页：站在社区的角度——谁在招人（四类来源）、按用工类型筛、零工兼职横滑、本周新发布、更早的岗位；简历、模拟面试、登记求职意向。 */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const kind = (params.get('k') ?? '') as PublisherKind | '';
  const type = (params.get('t') ?? '') as WorkType | '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [query, setQuery] = useState(q);
  const [resume] = useLoad(getResume);
  const [intent] = useLoad(getIntent);
  const [all, reload, error] = useLoad(() => getJobs());

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const set = (next: { k?: string; t?: string }) => {
    const p: Record<string, string> = {};
    const k = next.k ?? kind;
    const t = next.t ?? type;
    if (k) p.k = k;
    if (t) p.t = t;
    setParams(p, { replace: true });
  };

  const items = all?.items;
  const shown = useMemo(
    () =>
      (items ?? []).filter(
        (j) =>
          (!kind || j.publisher.kind === kind) &&
          (!type || j.work_type === type) &&
          (!query || j.title.includes(query) || j.publisher.name.includes(query)),
      ),
    [items, kind, type, query],
  );
  const filtered = !!(kind || type || query);
  const fresh = (items ?? []).filter((j) => j.is_new).length;

  return (
    <div className="r-page jb-page">
      <NavBar
        title="社区招聘"
        right={
          <Link to={`${BASE}/apply`} className="jb-icon" aria-label="我的投递">
            <ClipboardList size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll jb-scroll flat">
        <div className="jb-hero jb-in" style={rise(0)}>
          <div className="jb-hero-art" aria-hidden>
            <span className="a1">🤝</span>
            <span className="a2">🧹</span>
            <span className="a3">🍲</span>
          </div>
          <div className="jb-hero-tx">
            <small>汉阳澍社区 · 招聘服务站</small>
            <h2>社区帮您找家门口的活</h2>
            <p>居委会、物业、周边小店和邻居家要人，社区核实过才发；电话不外露，都由社区帮您转达。</p>
            <div className="jb-nums">
              {items ? (
                <>
                  <span>
                    <b>{items.length}</b>个在招
                  </span>
                  <span>
                    <b>{fresh}</b>个本周新发布
                  </span>
                </>
              ) : (
                <Skeleton className="jb-sk-nums">
                  <Sk w={66} h={17} className="jb-sk-warm" />
                  <Sk w={92} h={17} className="jb-sk-warm" />
                </Skeleton>
              )}
            </div>
          </div>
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

        <div className="jb-kinds jb-in" style={rise(1)}>
          {KINDS.map((k, i) => {
            const look = KIND_LOOK[k];
            return (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => set({ k: kind === k ? '' : k })}
                style={rise(i)}
              >
                <Emoji e={look.e} size={24} tile={48} color={look.color} />
                <b>{look.short}</b>
                <small>
                  {all ? (
                    `${all.kinds[k] ?? 0} 个在招`
                  ) : (
                    <Skeleton>
                      <Sk w={40} h={12} />
                    </Skeleton>
                  )}
                </small>
              </button>
            );
          })}
        </div>

        <label className="jb-search jb-in" style={rise(2)}>
          <Search size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜岗位，或谁家、哪家店" maxLength={20} />
        </label>
        <AppleChipGroup
          className="jb-pad"
          options={TYPES.map(([t, name]) => ({ value: t, label: name }))}
          value={type}
          onChange={(t) => set({ t })}
          ariaLabel="工作类型筛选"
          variant="chips"
          layout="scroll"
        />

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !items ? (
          <HomeSkeleton />
        ) : items.length === 0 ? (
          <div className="jb-empty jb-in">
            <Emoji e="📭" size={32} tile={60} color="#ff8a3d" className="jb-empty-ic" />
            <b>社区还没有发布招聘</b>
            <p>有合适的活社区会发在这里；也可以先登记求职意向，社区帮您留意。</p>
          </div>
        ) : filtered ? (
          shown.length === 0 ? (
            <div className="jb-empty jb-in">
              <Emoji e="🔍" size={32} tile={60} color="#ff8a3d" className="jb-empty-ic" />
              <b>没找到合适的岗位</b>
              <p>换个来源或关键词试试；也可以登记求职意向，有合适的社区推给您。</p>
            </div>
          ) : (
            <>
              <p className="jb-count">共 {shown.length} 个岗位</p>
              <JobList jobs={shown} />
            </>
          )
        ) : (
          <Overview jobs={items} />
        )}

        {items && intent && <IntentCard intent={intent} />}
      </div>
    </div>
  );
}

function JobList({ jobs, from = 0 }: { jobs: Job[]; from?: number }) {
  return (
    <div className="jb-list">
      {jobs.map((j, k) => (
        <JobCard key={j.id} job={j} i={from + k} />
      ))}
    </div>
  );
}

/** 没筛选时：零工兼职横滑、本周新发布、更早的岗位 */
function Overview({ jobs }: { jobs: Job[] }) {
  const flex = jobs.filter((j) => FLEXIBLE.includes(j.work_type)).slice(0, 8);
  const fresh = jobs.filter((j) => j.is_new);
  const older = jobs.filter((j) => !j.is_new);
  return (
    <>
      {flex.length > 0 && (
        <>
          <div className="jb-sec">
            <h3>
              <Emoji e="⚡" size={18} /> 零工 · 兼职<em>做半天、干几天，家门口就结</em>
            </h3>
          </div>
          <div className="jb-gigs">
            {flex.map((j, k) => (
              <GigCard key={j.id} job={j} i={k} />
            ))}
          </div>
        </>
      )}
      {fresh.length > 0 && (
        <>
          <div className="jb-sec">
            <h3>
              本周新发布<em>{fresh.length} 个</em>
            </h3>
          </div>
          <JobList jobs={fresh} />
        </>
      )}
      {older.length > 0 && (
        <>
          <div className="jb-sec">
            <h3>
              更早的岗位<em>{older.length} 个</em>
            </h3>
          </div>
          <JobList jobs={older} from={fresh.length} />
        </>
      )}
    </>
  );
}

/** 底部：登记求职意向；登记过的显示想找什么、社区推荐了几个 */
function IntentCard({ intent }: { intent: Intent | undefined }) {
  const on = intent?.registered && intent.active;
  const pushed = intent?.pushed?.length ?? 0;
  return (
    <Link to={`${BASE}/intent`} className="jb-intent jb-in">
      <Emoji e={on ? '📮' : '🙋'} size={26} tile={50} color="#ff8a3d" />
      <span>
        <b>{on ? '求职意向已登记' : '没看到合适的？告诉社区'}</b>
        <small>
          {on
            ? pushed
              ? `社区给您推荐了 ${pushed} 个岗位，去看看`
              : `想找：${intent?.wish}`
            : '说说想找什么活、什么时间有空，有合适的社区推给您'}
        </small>
      </span>
      <ChevronRight size={18} className="jb-go" />
    </Link>
  );
}

/** 岗位还没回来：零工横滑三张小卡，「本周新发布」标题和三张岗位卡（来源方块、岗位名薪资、发布方、用工类型和地点、标签） */
function HomeSkeleton() {
  return (
    <Skeleton>
      <div className="jb-sec">
        <h3>
          <Emoji e="⚡" size={18} /> 零工 · 兼职<em>做半天、干几天，家门口就结</em>
        </h3>
      </div>
      <div className="jb-gigs">
        {[0, 1, 2].map((i) => (
          <div key={i} className="jb-gig">
            <span className="jb-gig-top">
              <Sk w={36} h={36} r={11} className="jb-sk-warm" />
              <Sk w={52} h={20} r={10} className="jb-sk-gray" />
            </span>
            <Sk w={90} h={16} style={{ margin: '3px 0' }} />
            <Sk w={64} h={16} className="jb-sk-red" />
            <Sk w={100} h={12} />
            <Sk w={80} h={12} />
          </div>
        ))}
      </div>
      <div className="jb-sec">
        <Sk w={120} h={20} style={{ margin: '1px 0' }} />
      </div>
      <div className="jb-list">
        {[72, 96, 60].map((w) => (
          <div key={w} className="jb-card jb-job">
            <Sk w={46} h={46} r={14} className="jb-sk-t" />
            <span className="jb-job-body">
              <span className="jb-card-top">
                <Sk w={w} h={17} style={{ margin: '3px 0' }} />
                <Sk w={58} h={17} className="jb-sk-red" style={{ margin: '3px 0' }} />
              </span>
              <span className="jb-pub">
                <Sk w={110} h={13} />
              </span>
              <span className="jb-meta">
                <Sk w={44} h={20} r={10} className="jb-sk-gray" />
                <Sk w={64} h={13} />
                <Sk w={120} h={13} />
              </span>
              <span className="jb-meta">
                <Sk w={52} h={22} className="jb-sk-t" />
                <Sk w={52} h={22} className="jb-sk-t" />
              </span>
            </span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
