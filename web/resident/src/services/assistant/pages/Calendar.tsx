import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, NavBar, Skeleton, useLoad } from '../../../components';
import { addDays, BASE, byTime, cnToday, dayLabel, getRange, type Item, weekday } from '../api';
import { ItemRow, ItemRowSk, rise } from '../parts';

const HEAD = ['一', '二', '三', '四', '五', '六', '日'];

function monthStart(day: string) {
  return `${day.slice(0, 8)}01`;
}

/** 日历：周视图 / 月视图，点一天看那天的事项。地址里记着看的哪天、哪种视图，返回时还在原处。 */
export default function Calendar() {
  const [params, setParams] = useSearchParams();
  const view = params.get('v') === 'month' ? 'month' : 'week';
  const today = cnToday();
  const picked = params.get('d') ?? today;
  const go = (patch: Record<string, string>) => setParams({ v: view, d: picked, ...patch }, { replace: true });

  const [start, end, days] = useMemo(() => {
    if (view === 'week') {
      const s = addDays(picked, -weekday(picked));
      return [s, addDays(s, 6), Array.from({ length: 7 }, (_, k) => addDays(s, k))];
    }
    const first = monthStart(picked);
    const s = addDays(first, -weekday(first));
    const list = Array.from({ length: 42 }, (_, k) => addDays(s, k));
    return [s, list[41], list];
  }, [view, picked]);

  const [data, reload, error] = useLoad(() => getRange(start, end), [start, end]);
  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of data?.items ?? []) if (it.day) m.set(it.day, [...(m.get(it.day) ?? []), it]);
    for (const list of m.values()) list.sort(byTime);
    return m;
  }, [data]);

  const shift = (n: number) => {
    if (view === 'week') return go({ d: addDays(picked, n * 7) });
    const [y, m] = picked.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    go({ d: t.toISOString().slice(0, 10) });
  };
  const [y, m] = (view === 'month' ? picked : start).split('-').map(Number);
  const list = byDay.get(picked) ?? [];

  return (
    <div className="r-page as-page">
      <NavBar
        title="日历"
        right={
          <Link to={`${BASE}/new`} className="as-icon" aria-label="添加">
            <Plus size={24} strokeWidth={1.9} />
          </Link>
        }
      />
      <div className="r-scroll as-scroll flat">
        <div className="as-seg" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'week'} onClick={() => go({ v: 'week' })}>
            周
          </button>
          <button type="button" role="tab" aria-selected={view === 'month'} onClick={() => go({ v: 'month' })}>
            月
          </button>
        </div>
        <div className="as-cal-head">
          <button type="button" className="as-icon" onClick={() => shift(-1)} aria-label="往前">
            <ChevronLeft size={22} />
          </button>
          <b>
            {y}年{m}月
          </b>
          <button type="button" className="as-icon" onClick={() => shift(1)} aria-label="往后">
            <ChevronRight size={22} />
          </button>
          {picked !== today && (
            <button type="button" className="as-today" onClick={() => go({ d: today })}>
              回今天
            </button>
          )}
        </div>
        <div className={`as-cal ${view}`}>
          {HEAD.map((h) => (
            <span key={h} className="as-cal-w">
              {h}
            </span>
          ))}
          {days.map((d) => {
            const items = byDay.get(d) ?? [];
            const out = view === 'month' && d.slice(0, 7) !== picked.slice(0, 7);
            return (
              <button
                type="button"
                key={d}
                className={`as-cal-d${d === today ? ' today' : ''}${out ? ' out' : ''}`}
                aria-pressed={d === picked}
                aria-label={`${dayLabel(d)}，${items.length} 条`}
                onClick={() => go({ d })}
              >
                <b>{Number(d.slice(8))}</b>
                <span className="as-cal-dots">
                  {items.slice(0, 3).map((it) => (
                    <i key={it.id} className={`${it.kind}${it.done ? ' done' : ''}`} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="as-sec">
          <h3>
            {dayLabel(picked)}
            <em>{list.length}</em>
          </h3>
          <Link to={`${BASE}/new?day=${picked}`}>加一条</Link>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <CalendarSkeleton />
        ) : list.length ? (
          <div className="as-list" key={picked}>
            {list.map((it, k) => (
              <ItemRow key={it.id} item={it} i={k} />
            ))}
          </div>
        ) : (
          <p className="as-blank as-in" style={rise(0)}>
            这天没有安排
          </p>
        )}
      </div>
    </div>
  );
}

/** 日历下面那一天的事项骨架（周/月格子、日期标题不等数据照常）：两条事项卡，小圆点 + 标题 + 类型时间 + 备注 */
function CalendarSkeleton() {
  return (
    <Skeleton className="as-list">
      <ItemRowSk title="56%" note="34%" />
      <ItemRowSk title="40%" note="44%" />
    </Skeleton>
  );
}
