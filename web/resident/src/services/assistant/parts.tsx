import { Bell, Check, Clock } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { BASE, cnToday, type Item, whenText } from './api';

export const rise = (i: number) => ({ '--i': i }) as CSSProperties;

const KIND_TONE: Record<string, string> = { event: '', reminder: 'orange', todo: 'gray' };

/** 一条事项：左边圆圈勾选（待办、提醒），右边标题、时间、备注；点进详情。 */
export function ItemRow({ item, i, onToggle }: { item: Item; i: number; onToggle?: (item: Item) => void }) {
  return (
    <div className={`as-item as-in${item.done ? ' done' : ''}`} style={rise(i)}>
      {onToggle ? (
        <button
          type="button"
          className="as-check"
          aria-pressed={item.done}
          aria-label={item.done ? '标成没做完' : '标成做完了'}
          onClick={() => onToggle(item)}
        >
          <Check size={16} strokeWidth={3} />
        </button>
      ) : (
        <span className={`as-dot ${item.kind}`} />
      )}
      <Link to={`${BASE}/i/${item.id}`} className="as-item-body">
        <b>{item.title}</b>
        <span className="as-meta">
          <span className={`as-kind ${KIND_TONE[item.kind]}`}>{item.kind_name}</span>
          {(item.day || item.time) && (
            <span className={!item.done && item.kind === 'todo' && item.day && item.day < cnToday() ? 'as-late' : ''}>
              <Clock size={13} />
              {whenText(item)}
            </span>
          )}
          {item.remind_before !== null && !item.done && (
            <span>
              <Bell size={13} />
              {item.reminded_at ? '已提醒' : '会提醒'}
            </span>
          )}
        </span>
        {item.note && <small>{item.note}</small>}
      </Link>
    </div>
  );
}
