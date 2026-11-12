import { Clock3, MapPin, Mic2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorState, Loading, NavBar, useToast } from '../../../components';
import { cancelSignup, listEvents, type OpcEvent, signup } from '../opc-api';
import { tint } from './look';

const KIND_COLOR: Record<string, string> = { salon: '#ef6c9c', class: '#3370ff', match: '#20a35a' };
const pad = (n: number) => String(n).padStart(2, '0');

/** OPC 活动：沙龙、培训课、供需对接。报名满了、开始了不能报（后端拦），报名进度条一眼看出还剩几个位。 */
export default function Events() {
  const [list, setList] = useState<OpcEvent[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(0);
  const toast = useToast();
  const load = useCallback(() => {
    setError('');
    listEvents().then(setList, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const act = async (e: OpcEvent) => {
    if (e.mine && !window.confirm('取消报名？')) return;
    setBusy(e.id);
    try {
      setList(await (e.mine ? cancelSignup(e.id) : signup(e.id)));
      toast(e.mine ? '取消了' : '报上名了，活动前一天记得看消息');
    } catch (err) {
      toast((err as Error).message, 'err');
    }
    setBusy(0);
  };

  return (
    <div className="r-page op-page">
      <NavBar title="OPC 活动" />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={load} />}
        {!list && !error && <Loading />}
        {list?.length === 0 && <p className="cm-empty">最近没有活动，过几天再来看看</p>}
        <div className="op-list">
          {list?.map((e, i) => {
            const start = new Date(e.starts_at);
            const end = new Date(e.ends_at);
            const full = e.signed >= e.capacity;
            return (
              <article
                key={e.id}
                className="op-event"
                style={{ ...tint(KIND_COLOR[e.kind] ?? '#3370ff'), '--i': i } as React.CSSProperties}
              >
                <div className="op-event-date">
                  <small>{start.getMonth() + 1}月</small>
                  <b>{start.getDate()}</b>
                  <small>周{'日一二三四五六'[start.getDay()]}</small>
                </div>
                <div className="op-event-main">
                  <span className="op-kind">{e.kind_name}</span>
                  <h3>{e.title}</h3>
                  <p className="op-event-meta">
                    <Clock3 size={13} />
                    {pad(start.getHours())}:{pad(start.getMinutes())}–{pad(end.getHours())}:{pad(end.getMinutes())}
                  </p>
                  <p className="op-event-meta">
                    <MapPin size={13} />
                    {e.place}
                  </p>
                  <p className="op-event-meta">
                    <Mic2 size={13} />
                    {e.host}
                  </p>
                  <p className="op-event-intro">{e.intro}</p>
                  <div className="op-event-foot">
                    <div
                      className="op-progress"
                      role="progressbar"
                      aria-label="报名人数"
                      aria-valuemin={0}
                      aria-valuemax={e.capacity}
                      aria-valuenow={e.signed}
                    >
                      <i style={{ width: `${Math.min(100, (e.signed / e.capacity) * 100)}%` }} />
                    </div>
                    <small>
                      {e.signed}/{e.capacity}
                    </small>
                    <button
                      className={`op-chip-btn${e.mine ? ' ghost' : ''}`}
                      disabled={busy === e.id || (!e.mine && full)}
                      onClick={() => act(e)}
                    >
                      {e.mine ? '已报名 · 取消' : full ? '报满了' : '报名'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
