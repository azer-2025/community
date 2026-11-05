import { formatSize, type Space } from '../api';

/** 家庭空间：已用 / 总量，用到提醒线变橙色并说明满了会怎样。 */
export function SpaceBar({ space }: { space: Space }) {
  return (
    <div className={`r-card album-space${space.warn ? ' warn' : ''}`}>
      <div className="album-space-t">
        <span>
          家庭空间 <b>{formatSize(space.used)}</b> / {formatSize(space.total)}
        </span>
        <span>{space.percent}%</span>
      </div>
      <div className="album-bar" role="progressbar" aria-valuenow={space.percent} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${Math.max(space.percent, space.used ? 1 : 0)}%` }} />
      </div>
      {space.warn && <p className="album-space-tip">空间快满了，满了就传不上新照片</p>}
    </div>
  );
}
