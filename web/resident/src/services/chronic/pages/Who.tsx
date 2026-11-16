import { useNavigate } from 'react-router-dom';
import type { Person } from '../api';

/** 看谁的：自己、同户成员、我是授权家属的老人。切换后留在当前页。 */
export function Who({ people, current, path }: { people: Person[]; current: number | undefined; path: string }) {
  const navigate = useNavigate();
  if (people.length < 2) return null;
  return (
    <div className="cr-who" role="tablist">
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
            {p.me ? '我' : p.name}
          </button>
        );
      })}
    </div>
  );
}
