import { useEffect, useState } from 'react';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton } from '../../../components';
import { getEvents, type SecEvent } from '../api';
import { EventRow } from './Home';

const TABS = [
  ['', '全部'],
  ['new', '待处理'],
  ['handled', '已处理'],
  ['false_alarm', '误报'],
] as const;

/** 事件时间线：新的在前，按天分组，一次 30 条往前翻。 */
export default function Events() {
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<SecEvent[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);

  const load = (before?: number) => {
    setError('');
    if (before) setMore(true);
    getEvents(status, before).then(
      (r) => {
        setItems((old) => (before && old ? [...old, ...r.items] : r.items));
        setNext(r.next);
        setMore(false);
      },
      (e: Error) => {
        setError(e.message);
        setMore(false);
      },
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 换了筛选才从头加载
  useEffect(() => {
    setItems(null);
    load();
  }, [status]);

  const days: [string, SecEvent[]][] = [];
  for (const e of items ?? []) {
    const d = new Date(e.at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(e);
    else days.push([d, [e]]);
  }

  return (
    <div className="r-page sc">
      <NavBar title="安防事件" />
      <div className="sc-filter" role="tablist">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={status === k}
            className={status === k ? 'on' : ''}
            onClick={() => setStatus(k)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="r-scroll sc-scroll">
        {error && !items && <ErrorState message={error} onRetry={() => load()} />}
        {!items && !error && <EventsSkeleton />}
        {items && !items.length && <Empty>{status ? '这一类没有事件' : '还没有事件，设备报了什么会排在这里'}</Empty>}
        {days.map(([day, list]) => (
          <section key={day}>
            <h3 className="sc-day">{day}</h3>
            <ul className="r-card sc-evs sc-in">
              {list.map((e) => (
                <EventRow key={e.id} e={e} />
              ))}
            </ul>
          </section>
        ))}
        {error && items && <p className="sc-err sc-pad">{error}</p>}
        {next && (
          <div className="sc-pad">
            <Button block kind="ghost" loading={more} onClick={() => load(next)}>
              更早的事件
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 时间线：按天分三组，每组日期小标题 + 白卡里几条事件（图标、事件名+标签、设备时间、截图缩略图） */
function EventsSkeleton() {
  return (
    <Skeleton>
      {[['46%', '38%'], ['40%'], ['52%']].map((rows) => (
        <section key={rows[0]}>
          <h3 className="sc-day">
            <Sk w={104} h={15} r={5} />
          </h3>
          <ul className="r-card sc-evs">
            {rows.map((w, i) => (
              <li key={w}>
                <div className="sc-ev">
                  <Sk w={38} h={38} r={12} />
                  <span className="sc-ev-t">
                    <Sk w={w} h={17} r={6} style={{ margin: '2px 0' }} />
                    <Sk w="62%" h={12} style={{ marginTop: 4 }} />
                  </span>
                  {i !== 1 && <Sk w={64} h={40} r={8} />}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Skeleton>
  );
}
