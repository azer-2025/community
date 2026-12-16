import { useNavigate } from 'react-router-dom';
import type { Person } from '../api';

// 与用药提醒一致：按名字固定头像颜色，切换或重新排序后也能认出同一位家人。
const COLORS = ['#3370ff', '#12a594', '#7c5cff', '#f08c00', '#e5487c', '#2f9e44', '#4f5bd5', '#0c8ce9'];
function avatarColor(name: string) {
  let value = 0;
  for (const c of name) value = (value * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return COLORS[value % COLORS.length];
}

/** 看谁的：自己、同户成员、我是授权家属的老人。切换后留在当前页。 */
export function Who({ people, current, path }: { people: Person[]; current: number | undefined; path: string }) {
  const navigate = useNavigate();
  if (people.length < 2) return null;
  return (
    <div className="cr-who" role="tablist" aria-label="选择家人">
      {people.map((p) => {
        const on = p.me ? current === undefined : current === p.id;
        return (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'on' : ''}
            onClick={() => navigate(p.me ? path : `${path}?p=${p.id}`, { replace: true })}
          >
            <span className="cr-avatar" style={{ background: avatarColor(p.name) }} aria-hidden>
              {Array.from(p.name)[0] || '我'}
            </span>
            {p.me ? '我' : p.name}
          </button>
        );
      })}
    </div>
  );
}
