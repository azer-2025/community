import { useParams } from 'react-router-dom';
import { ErrorState, Skeleton } from '../../../components';
import { MonthGrid, SkMonth, useSentinel, useTimeline } from '../timeline';
import { AlbumHeader } from './PotluckUi';

/** 一个场景：只有按月的方格，没有头；本月 12 张一屏多，再露出下个月的标题 */
function ScenePageSkeleton() {
  return (
    <Skeleton>
      <SkMonth w={44} n={12} />
      <SkMonth w={36} n={3} />
    </Skeleton>
  );
}

/** 一个场景的全部照片（时间线同样的格子） */
export default function ScenePage() {
  const { tag = '' } = useParams();
  const timeline = useTimeline(0, { tag });
  const sentinel = useSentinel(timeline.more);
  return (
    <div className="r-page pa-page">
      <AlbumHeader title={tag} />
      <div className="r-scroll">
        {!timeline.done && !timeline.photos.length && !timeline.error && <ScenePageSkeleton />}
        <MonthGrid photos={timeline.photos} />
        <div ref={sentinel} />
        {timeline.error && <ErrorState message={timeline.error} onRetry={timeline.retry} />}
        {timeline.done && <p className="album-end">共 {timeline.photos.length} 张</p>}
      </div>
    </div>
  );
}
