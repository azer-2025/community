import { ChevronRight, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { home } from '../api';

const day = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

/** 学情周报首页：档案里的孩子，各自最近一份周报。 */
export default function Home() {
  const [data, reload, error] = useLoad(home);
  return (
    <div className="r-page wk-page">
      <NavBar title="学情周报" />
      <div className="r-scroll">
        <div className="kd-hero">
          <Emoji e="📊" size={30} tile={56} color="var(--kd-ink)" />
          <h2>孩子这周学得怎么样</h2>
          <p>
            汇总成长伙伴、口语陪练、作文批改、绘本伴读这一周的记录，写一段看得懂的点评和下周建议，再推荐几家社区托管和兴趣班。
          </p>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <>
            <h3 className="r-sec-title">孩子</h3>
            {data.children.length === 0 && (
              <>
                <p className="kd-empty">
                  还没有给孩子建档案。先在「成长伙伴」里给孩子建档案，孩子用过儿童服务后就能出周报。
                </p>
                <Link to="/s/study/new" className="r-btn ghost block kd-add">
                  <Plus size={18} />
                  去成长伙伴建档案
                </Link>
              </>
            )}
            {data.children.map((c) => (
              <Link key={c.id} to={`/s/weekly/child/${c.id}`} className="r-card kd-row">
                <span className="kd-avatar">{c.nickname.slice(0, 1)}</span>
                <span className="kd-row-main">
                  <strong>
                    {c.nickname} · {c.grade}
                  </strong>
                  <small>
                    {c.latest
                      ? `最近一份：${day(c.latest.week_start)}～${day(c.latest.week_end)}，学了 ${c.latest.total_minutes} 分钟`
                      : '还没有周报，点进去生成'}
                  </small>
                </span>
                <ChevronRight size={18} />
              </Link>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** 孩子还没回来：「孩子」标题照常，两行孩子（浅蓝头像圆、称呼年级、最近一份周报一行、箭头） */
function HomeSkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">孩子</h3>
      {['30%', '38%'].map((w) => (
        <div key={w} className="r-card kd-row">
          <Sk w={44} h={44} className="wk-sk-tint" />
          <span className="kd-row-main wk-sk-col">
            <Sk w={w} h={17} />
            <Sk w="88%" h={13} />
          </span>
          <Sk w={18} h={18} r={4} />
        </div>
      ))}
    </Skeleton>
  );
}
