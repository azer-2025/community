import { Bell, Check, Clock } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Sk } from '../../components';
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

/**
 * 一条事项的骨架（和上面 ItemRow 一样的卡片）：勾选圈或小圆点、标题、类型小标签 + 时间、可选一行备注。
 * 各页面的骨架按自己那页真实的条数、勾选圈/圆点、有没有备注来摆；待办的类型标签是灰的（todo）。
 */
export function ItemRowSk({
  check,
  title,
  note,
  todo,
}: {
  check?: boolean;
  title: string;
  note?: string;
  todo?: boolean;
}) {
  return (
    <div className="as-item">
      {check ? <Sk w={28} h={28} className="as-sk-check" /> : <Sk w={10} h={10} style={{ margin: '8px 9px 0' }} />}
      <span className="as-item-body as-sk-body">
        <Sk w={title} h={17} />
        <span className="as-sk-meta">
          <Sk w={36} h={20} r={10} className={todo ? undefined : 'as-sk-tint'} />
          <Sk w={80} h={13} />
          <Sk w={56} h={13} />
        </span>
        {note && <Sk w={note} h={13} />}
      </span>
    </div>
  );
}
