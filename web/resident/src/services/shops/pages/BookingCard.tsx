import { CalendarClock, Ticket, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useToast } from '../../../components';
import {
  BOOK_NOTE_MAX,
  bookSlot,
  cancelBooking,
  getSlots,
  leaveQueue,
  md,
  type Slot,
  type StoreBooking,
  takeNumber,
} from '../api';

/** 「今天」「明天」「11月15日」 */
const dayName = (iso: string, days: string[]) =>
  days.indexOf(iso) === 0 ? '今天' : days.indexOf(iso) === 1 ? '明天' : md(iso);

/**
 * 店铺页的排号、预约（D-222）：门店开了排号，取号、看前面几位、不排了；开了预约，选哪天哪个时段约、取消。
 * 都没开、也没有我约的，这一块不显示。
 */
export function BookingCard({
  storeId,
  b,
  openNow,
  onChange,
}: {
  storeId: number;
  b: StoreBooking;
  openNow: boolean;
  onChange: (b: StoreBooking) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const run = (p: Promise<StoreBooking>, done: string) => {
    setBusy(true);
    p.then(
      (x) => {
        onChange(x);
        toast(done);
      },
      (e: Error) => toast(e.message, 'err'),
    ).finally(() => setBusy(false));
  };
  if (!b.queue_on && !b.booking_on && b.my_bookings.length === 0 && !b.my_ticket) return null;
  const t = b.my_ticket;
  return (
    <section>
      <h2 className="sh-cat">排号预约</h2>
      <div className="sh-bk">
        {(b.queue_on || t) && (
          <div className="sh-bk-row">
            <span className="sh-bk-ic">
              <Ticket size={18} />
            </span>
            {t ? (
              <span className="sh-bk-tx">
                <b>
                  我的号 <em>{t.no}</em> 号
                </b>
                <small>{t.status === 'called' ? '叫到你了，请到店' : `前面还有 ${t.ahead} 位`}</small>
              </span>
            ) : (
              <span className="sh-bk-tx">
                <b>排号</b>
                <small>{openNow ? `现在 ${b.waiting} 位在排` : '营业时间里才能取号'}</small>
              </span>
            )}
            {t ? (
              <button className="sh-bk-btn ghost" disabled={busy} onClick={() => run(leaveQueue(t.id), '不排了')}>
                不排了
              </button>
            ) : (
              <button
                className="sh-bk-btn"
                disabled={busy || !openNow}
                onClick={() => run(takeNumber(storeId), '取到号了，叫到你时这里会显示')}
              >
                取号
              </button>
            )}
          </div>
        )}
        {b.my_bookings.map((x) => (
          <div key={x.id} className="sh-bk-row">
            <span className="sh-bk-ic">
              <CalendarClock size={18} />
            </span>
            <span className="sh-bk-tx">
              <b className={x.status === 'cancelled' ? 'off' : ''}>
                {x.status === 'cancelled' ? '约过' : '已约'} {dayName(x.day, b.days.length ? b.days : [x.day])} {x.slot}
              </b>
              <small>{x.status === 'cancelled' ? `店里取消了：${x.cancel_reason}` : x.note || '到店报手机尾号'}</small>
            </span>
            {x.status === 'booked' ? (
              <button
                className="sh-bk-btn ghost"
                disabled={busy}
                onClick={() => run(cancelBooking(x.id), '预约取消了')}
              >
                取消
              </button>
            ) : (
              <span className="sh-bk-off">已取消</span>
            )}
          </div>
        ))}
        {b.booking_on && (
          <div className="sh-bk-row">
            <span className="sh-bk-ic">
              <CalendarClock size={18} />
            </span>
            <span className="sh-bk-tx">
              <b>预约到店</b>
              <small>选哪天、几点，到了不用等</small>
            </span>
            <button className="sh-bk-btn" disabled={busy} onClick={() => setSheet(true)}>
              预约
            </button>
          </div>
        )}
      </div>
      {sheet && (
        <BookSheet
          storeId={storeId}
          days={b.days}
          onClose={() => setSheet(false)}
          onDone={(x) => {
            onChange(x);
            setSheet(false);
            toast('约好了，到店报手机尾号');
          }}
        />
      )}
    </section>
  );
}

function BookSheet({
  storeId,
  days,
  onClose,
  onDone,
}: {
  storeId: number;
  days: string[];
  onClose: () => void;
  onDone: (b: StoreBooking) => void;
}) {
  const toast = useToast();
  const [day, setDay] = useState(days[0]);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [error, setError] = useState('');
  const [slot, setSlot] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSlots(null);
    setSlot('');
    setError('');
    getSlots(storeId, day).then(setSlots, (e: Error) => setError(e.message));
  }, [storeId, day]);
  const open = slots?.filter((s) => !s.past) ?? [];
  const submit = () => {
    setBusy(true);
    bookSlot(storeId, day, slot, note).then(onDone, (e: Error) => {
      setBusy(false);
      toast(e.message, 'err');
    });
  };
  return (
    <>
      <button className="sh-dim" aria-label="关闭" onClick={onClose} />
      <div className="sh-sheet" role="dialog" aria-label="预约到店">
        <div className="sh-sheet-h">
          <b>预约到店</b>
          <button className="sh-icon" aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="sh-bk-days">
          {days.map((d) => (
            <button key={d} className={d === day ? 'on' : ''} onClick={() => setDay(d)}>
              {dayName(d, days)}
            </button>
          ))}
        </div>
        {error && <div className="r-state">{error}</div>}
        {!slots && !error && <div className="r-state">正在看哪些时段能约…</div>}
        {slots && open.length === 0 && <div className="r-state">这天没有能约的时段了，换一天吧</div>}
        <div className="sh-bk-slots">
          {open.map((s) => (
            <button
              key={s.slot}
              className={s.slot === slot ? 'on' : ''}
              disabled={s.left === 0}
              onClick={() => setSlot(s.slot)}
            >
              {s.slot}
              <small>{s.left === 0 ? '约满' : `剩 ${s.left}`}</small>
            </button>
          ))}
        </div>
        <input
          className="sh-note"
          value={note}
          maxLength={BOOK_NOTE_MAX}
          placeholder="备注（可不填）：几个人、要做什么"
          onChange={(e) => setNote(e.target.value)}
        />
        <button className="sh-bk-go" disabled={busy || !slot} onClick={submit}>
          {slot ? `约 ${dayName(day, days)} ${slot}` : '选一个时段'}
        </button>
      </div>
    </>
  );
}
