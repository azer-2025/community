import { Armchair, MapPin, Presentation, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorState, Loading, NavBar, useToast } from '../../../components';
import {
  type Booking,
  book,
  cancelBooking,
  dayLabel,
  getOpcMeta,
  getSpaces,
  type OpcMeta,
  type SpaceDays,
} from '../opc-api';

/**
 * 预约共享空间：选空间、选日子、点时段。工位看剩几个座，会议室一个时段一人；
 * 我的预约放最上面，能取消（开始前 CANCEL_BEFORE_MIN 分钟内不行，后端拦）。免费，不用先入驻。
 */
export default function Space() {
  const [meta, setMeta] = useState<OpcMeta>();
  const [data, setData] = useState<{ spaces: SpaceDays[]; mine: Booking[] }>();
  const [error, setError] = useState('');
  const [spaceId, setSpaceId] = useState<number>();
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState('');
  const toast = useToast();

  const load = useCallback(() => {
    setError('');
    Promise.all([getOpcMeta(), getSpaces()]).then(
      ([m, d]) => {
        setMeta(m);
        setData(d);
        setSpaceId((id) => id ?? d.spaces[0]?.id);
        setDay((x) => x || d.spaces[0]?.days[0]?.day || '');
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const refresh = () => getSpaces().then(setData, (e: Error) => toast(e.message, 'err'));
  const act = async (key: string, run: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await run();
      toast(ok);
      await refresh();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy('');
  };

  if (error)
    return (
      <div className="r-page op-page">
        <NavBar title="预约工位" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  if (!meta || !data)
    return (
      <div className="r-page op-page">
        <NavBar title="预约工位" />
        <Loading />
      </div>
    );

  const space = data.spaces.find((s) => s.id === spaceId) ?? data.spaces[0];
  const slots = space?.days.find((d) => d.day === day)?.slots ?? [];
  return (
    <div className="r-page op-page">
      <NavBar title="预约工位" />
      <div className="r-scroll">
        {data.mine.length > 0 && (
          <section className="op-card op-mybook">
            <h2 className="op-h">我的预约</h2>
            {data.mine.map((b) => (
              <div key={b.id} className="op-mybook-row">
                <div>
                  <b>
                    {dayLabel(b.day)} · {b.slot_name}
                  </b>
                  <small>
                    {b.space.name} · {b.time}
                  </small>
                </div>
                <button
                  className="op-chip-btn ghost"
                  disabled={busy === `c${b.id}`}
                  onClick={() =>
                    window.confirm('取消这个预约？') && act(`c${b.id}`, () => cancelBooking(b.id), '取消了')
                  }
                >
                  取消
                </button>
              </div>
            ))}
          </section>
        )}

        <div className="op-spaces">
          {data.spaces.map((s) => {
            const Icon = s.kind === 'desk' ? Armchair : Presentation;
            return (
              <button
                key={s.id}
                className={`op-space${s.id === space?.id ? ' on' : ''}`}
                aria-pressed={s.id === space?.id}
                onClick={() => setSpaceId(s.id)}
              >
                <Icon size={22} strokeWidth={1.8} />
                <b>{s.name}</b>
                <small>{s.kind === 'desk' ? `${s.seats} 个座位` : `能坐 ${s.seats} 人`}</small>
              </button>
            );
          })}
        </div>

        {space && (
          <section className="op-card op-space-info">
            <p>
              <MapPin size={14} />
              {space.place}
            </p>
            <p>
              <Users size={14} />
              {space.kind === 'desk' ? '一个时段一人一个座' : '一个时段整间给你'}
            </p>
            <div className="op-tags">
              {space.facilities.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </div>
          </section>
        )}

        <div className="op-days">
          {space?.days.map((d) => {
            const [w1, w2] = dayLabel(d.day).split(' ');
            const free = d.slots.filter((x) => !x.past && x.left > 0).length;
            return (
              <button key={d.day} className={d.day === day ? 'on' : ''} onClick={() => setDay(d.day)}>
                <small>{w2}</small>
                <b>{w1.replace(/^\d+月/, '')}</b>
                <i className={free ? '' : 'none'} />
              </button>
            );
          })}
        </div>

        <section className="op-slots">
          {slots.map((x) => {
            const info = meta.slots[x.slot];
            const full = x.left <= 0;
            const state = x.mine ? 'mine' : x.past ? 'past' : full ? 'full' : 'free';
            return (
              <div key={x.slot} className={`op-slot st-${state}`}>
                <div>
                  <b>{info.name}</b>
                  <span>
                    {info.start}–{info.end}
                  </span>
                </div>
                <small>
                  {x.mine
                    ? '你约了'
                    : x.past
                      ? '已开始'
                      : full
                        ? '约满了'
                        : space.kind === 'desk'
                          ? `剩 ${x.left} 个座`
                          : '空着'}
                </small>
                {x.mine ? (
                  <button
                    className="op-chip-btn ghost"
                    disabled={busy === `c${x.mine}`}
                    onClick={() => act(`c${x.mine}`, () => cancelBooking(x.mine as number), '取消了')}
                  >
                    取消
                  </button>
                ) : (
                  <button
                    className="op-chip-btn"
                    disabled={x.past || full || busy === `${x.slot}`}
                    onClick={() => act(x.slot, () => book(space.id, day, x.slot), '约好了，到点去前台报名字就行')}
                  >
                    预约
                  </button>
                )}
              </div>
            );
          })}
        </section>
        <p className="op-note">
          免费使用，不用先入驻。能约 {meta.limits.book_days} 天内的，每人同时留着 {meta.limits.book_active}{' '}
          个预约；开始前 {meta.limits.cancel_before_min} 分钟内不能取消。
        </p>
      </div>
    </div>
  );
}
