import { useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar } from '../../../components';
import { MonthGrid, useSentinel, useTimeline } from '../timeline';

/** 一个场景的全部照片（时间线同样的格子） */
export default function ScenePage() {
  const { tag = '' } = useParams();
  const timeline = useTimeline(0, { tag });
  const sentinel = useSentinel(timeline.more);
  return (
    <div className="r-page">
      <NavBar title={tag} />
      <div className="r-scroll">
        {!timeline.done && !timeline.photos.length && !timeline.error && <Loading variant="grid" />}
        <MonthGrid photos={timeline.photos} />
        <div ref={sentinel} />
        {timeline.error && <ErrorState message={timeline.error} onRetry={timeline.retry} />}
        {timeline.done && <p className="album-end">共 {timeline.photos.length} 张</p>}
      </div>
    </div>
  );
}
