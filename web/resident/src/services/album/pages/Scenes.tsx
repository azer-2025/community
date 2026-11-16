import { Link } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { getScenes } from '../api';

/** 场景分页：两列 4:5 的封面卡（圆角 18，左下角标签名和张数），两排一屏，底下一行说明 */
function ScenesSkeleton() {
  return (
    <Skeleton>
      <div className="album-scenes">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="sk album-sc album-sk-sc">
            <span>
              <Sk w={44} h={19} r={6} style={{ margin: '3px 0 4px' }} />
              <Sk w={30} h={13} r={5} />
            </span>
          </span>
        ))}
      </div>
      <p className="album-foot">
        <SkText widths={['92%', '40%']} size={15} gap={8} />
      </p>
    </Skeleton>
  );
}

/** 场景（A3-33）：管家看图打的标签，每个标签一张封面、几张照片 */
export function ScenesTab() {
  const [scenes, reload, error] = useLoad(getScenes, []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!scenes) return <ScenesSkeleton />;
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
