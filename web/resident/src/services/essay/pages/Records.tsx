import { useParams } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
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
          <RecordsSkeleton />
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
          <RecordViewSkeleton />
        ) : r.status !== 'done' ? (
          <Empty>{r.status === 'failed' ? '这篇没批完' : '还在批改中'}</Empty>
        ) : (
          <ReviewBody r={r} />
        )}
      </div>
    </div>
  );
}

/** 家长看记录：一行一篇（题目、时间年级字数、右边分数） */
function RecordsSkeleton() {
  return (
    <Skeleton className="kd-list">
      {['50%', '38%', '56%', '44%'].map((w) => (
        <div key={w} className="r-card kd-row">
          <span className="kd-row-main">
            <Sk w={w} h={17} r={6} />
            <Sk w="62%" h={12} style={{ marginTop: 7 }} />
          </span>
          <Sk w={44} h={24} r={6} />
          <Sk w={8} h={14} r={3} />
        </div>
      ))}
    </Skeleton>
  );
}

/** 家长看一篇：分数卡（分数、几类文、总评）、逐段点评标题、一段长的点评卡 */
function RecordViewSkeleton() {
  return (
    <Skeleton>
      <div className="r-card es-score">
        <Sk w={82} h={46} r={10} />
        <Sk w={56} h={22} r={11} />
        <SkText widths={['92%', '86%', '48%']} size={15} gap={11} style={{ width: '100%', marginTop: 4 }} />
        <Sk w={64} h={20} r={10} />
      </div>
      <h3 className="r-sec-title">逐段点评</h3>
      <div className="r-card es-para">
        <Sk w={44} h={12} />
        <div className="es-para-text">
          <SkText widths={['100%', '94%', '98%', '90%', '36%']} size={14} gap={12} />
        </div>
        <Sk w="84%" h={14} />
        <Sk w="76%" h={14} />
        <Sk w="62%" h={14} />
      </div>
    </Skeleton>
  );
}
