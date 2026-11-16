import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { childPractice, childPractices } from '../api';
import { Bubbles } from './Bubbles';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 家长看孩子的口语练习记录。 */
export default function Records() {
  const childId = Number(useParams().id);
  const [data, reload, error] = useLoad(() => childPractices(childId), [childId]);
  return (
    <div className="r-page">
      <NavBar title={data ? `${data.child.nickname}的口语练习` : '口语练习'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <RecordsSkeleton />
        ) : (
          <>
            <div className="r-card sp-sum">
              <div>
                <strong>{data.count}</strong>
                <small>次练习</small>
              </div>
              <div>
                <strong>{data.avg ?? '—'}</strong>
                <small>平均分</small>
              </div>
            </div>
            {data.practices.length === 0 && <Empty>孩子还没练过。开启儿童模式后，孩子就能在这台手机上练了。</Empty>}
            <div className="kd-list">
              {data.practices.map((p) => (
                <Link key={p.id} to={`/s/speaking/child/${childId}/p/${p.id}`} className="r-card kd-row">
                  <span className="kd-row-main">
                    <strong>
                      {p.scene.title} · {p.scene.title_en}
                    </strong>
                    <small>
                      {fmt(p.created_at)} · {p.level} · 说了 {p.said} 句
                    </small>
                  </span>
                  {p.score != null ? (
                    <span className="kd-score">
                      {p.score}
                      <small>分</small>
                    </span>
                  ) : (
                    <Pill tone="gray">没练完</Pill>
                  )}
                  <ChevronRight size={18} />
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 家长看一次练习的完整对话（只读）。 */
export function RecordView() {
  const params = useParams();
  const childId = Number(params.id);
  const id = Number(params.pid);
  const [p, reload, error] = useLoad(() => childPractice(childId, id), [childId, id]);
  return (
    <div className="r-page sp-page">
      <NavBar title={p ? p.scene.title : '练习'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !p ? (
          <RecordViewSkeleton />
        ) : (
          <>
            <div className="sp-scene-bar">
              <strong>
                {p.scene.title_en}
                {p.score != null && ` · ${p.score} 分 ${p.band}`}
              </strong>
              <span>{fmt(p.created_at)}</span>
            </div>
            <Bubbles turns={p.turns ?? []} />
          </>
        )}
      </div>
    </div>
  );
}

/** 家长看记录：上面两格汇总（次数、平均分），下面一行一次练习（场景中英文、时间级别句数、分数） */
function RecordsSkeleton() {
  return (
    <Skeleton>
      <div className="r-card sp-sum">
        {['次练习', '平均分'].map((k) => (
          <div key={k} className="sp-sk-sum">
            <Sk w={40} h={28} r={6} />
            <Sk w={44} h={12} />
          </div>
        ))}
      </div>
      <div className="kd-list">
        {['66%', '58%', '72%'].map((w) => (
          <div key={w} className="r-card kd-row">
            <span className="kd-row-main">
              <Sk w={w} h={17} r={6} />
              <Sk w="70%" h={12} style={{ marginTop: 7 }} />
            </span>
            <Sk w={44} h={24} r={6} />
            <Sk w={8} h={14} r={3} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 家长看一次练习：场景条（英文名和分数、时间），下面老师和孩子一来一回的对话（只读，没有喇叭） */
function RecordViewSkeleton() {
  return (
    <Skeleton>
      <div className="sp-scene-bar">
        <Sk w="58%" h={16} r={5} style={{ margin: '2px 0 6px' }} />
        <Sk w={96} h={12} />
      </div>
      <div className="sp-talk">
        {[0, 1, 2].map((k) => (
          <div key={k} className="sp-talk-pair">
            <div className="sp-ai sp-sk-ai">
              <div className="sp-bubble">
                <SkText widths={['100%', k === 1 ? '70%' : '48%']} size={17} gap={9} />
                <Sk w="60%" h={12} style={{ marginTop: 8 }} />
              </div>
            </div>
            <div className="sp-kid sp-sk-kid">
              <div className="sp-bubble">
                <Sk w={k === 1 ? 110 : 160} h={17} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
