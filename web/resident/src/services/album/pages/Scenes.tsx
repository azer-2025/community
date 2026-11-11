import { Link } from 'react-router-dom';
import { ErrorState, Loading, useLoad } from '../../../components';
import { getScenes } from '../api';

/** 场景（A3-33）：管家看图打的标签，每个标签一张封面、几张照片 */
export function ScenesTab() {
  const [scenes, reload, error] = useLoad(getScenes, []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!scenes) return <Loading />;
  return (
    <>
      {scenes.items.length === 0 ? (
        <p className="album-hint">
          {scenes.waiting
            ? '管家正在看照片打标签，过一会儿再来看。'
            : '照片传上来后，管家会按旅行、聚餐、生日这些场景分好。'}
        </p>
      ) : (
        <div className="album-scenes">
          {scenes.items.map((s, i) => (
            <Link
              key={s.tag}
              to={`/s/album/scene/${encodeURIComponent(s.tag)}`}
              className="album-sc"
              style={{ '--i': i } as React.CSSProperties}
            >
              <img src={s.cover} alt="" loading="lazy" decoding="async" />
              <span>
                <b>{s.tag}</b>
                <small>{s.photos} 张</small>
              </span>
            </Link>
          ))}
        </div>
      )}
      <p className="album-foot">
        场景由管家看图自动分，照片传上来几分钟内出现{scenes.waiting ? `，还有 ${scenes.waiting} 张在看` : ''}。
      </p>
    </>
  );
}
