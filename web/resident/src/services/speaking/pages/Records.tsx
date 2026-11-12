import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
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
          <Loading />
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
          <Loading />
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
