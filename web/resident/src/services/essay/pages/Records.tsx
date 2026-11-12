import { useParams } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { childReview, childReviews } from '../api';
import { ReviewBody, ReviewRow } from './parts';

/** 家长看孩子的作文批改记录。 */
export default function Records() {
  const childId = Number(useParams().id);
  const [data, reload, error] = useLoad(() => childReviews(childId), [childId]);
  return (
    <div className="r-page es-page">
      <NavBar title={data ? `${data.child.nickname}的作文` : '作文批改'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : data.reviews.length === 0 ? (
          <Empty>孩子还没批改过作文。</Empty>
        ) : (
          <div className="kd-list">
            {data.reviews.map((r) => (
              <ReviewRow key={r.id} r={r} to={`/s/essay/child/${childId}/r/${r.id}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 家长看一篇作文的原文和批改（只读）。 */
export function RecordView() {
  const params = useParams();
  const childId = Number(params.id);
  const id = Number(params.rid);
  const [r, reload, error] = useLoad(() => childReview(childId, id), [childId, id]);
  return (
    <div className="r-page es-page">
      <NavBar title={r ? `《${r.title}》` : '作文'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !r ? (
          <Loading />
        ) : r.status !== 'done' ? (
          <Empty>{r.status === 'failed' ? '这篇没批完' : '还在批改中'}</Empty>
        ) : (
          <ReviewBody r={r} />
        )}
      </div>
    </div>
  );
}
