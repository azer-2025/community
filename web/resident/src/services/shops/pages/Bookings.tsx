import { CalendarClock, ChevronRight, Ticket } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { useShopLive } from '../../../lib/shop-live';
import { cancelBooking, dayWord, getMyVisits, type MyBooking, type VisitTicket } from '../api';
import { BASE } from './Home';

const toneOf = (b: MyBooking) =>
  b.status === 'booked' ? 'blue' : b.status === 'arrived' ? 'green' : b.status === 'no_show' ? 'orange' : 'gray';

/** 号：店名、状态，还在排的显示前面几位 */
function TicketRow({ t }: { t: VisitTicket }) {
  return (
    <Link className="sh-bk-row" to={`${BASE}/store/${t.store.id}`}>
      <span className="sh-bk-ic">
        <Ticket size={18} />
      </span>
      <span className="sh-bk-tx">
        <b>
          {t.store.name} <em>{t.no}</em> 号
        </b>
        <small>
          {t.status === 'called'
            ? '叫到你了，请到店'
            : t.status === 'waiting'
              ? `前面还有 ${t.ahead} 位`
              : t.status_name}
        </small>
      </span>
      <ChevronRight size={16} className="sh-bk-chev" />
    </Link>
  );
}

/** 预约：哪天几点、哪家店；还没到的可以取消，店里取消的写着原因 */
function BookingRow({ b, onCancel, busy }: { b: MyBooking; onCancel?: () => void; busy: boolean }) {
  const why =
    b.status === 'cancelled'
      ? b.cancelled_by === 'merchant'
        ? `店里取消了：${b.cancel_reason}`
        : '你取消了'
      : b.note || '到店报手机尾号';
  return (
    <div className="sh-bk-row">
      <Link className="sh-bk-ic" to={`${BASE}/store/${b.store.id}`} aria-label={b.store.name}>
        <CalendarClock size={18} />
      </Link>
      <Link className="sh-bk-tx" to={`${BASE}/store/${b.store.id}`}>
        <b className={b.status === 'cancelled' ? 'off' : ''}>
          {dayWord(b.day)} {b.slot}
        </b>
        <small>
          {b.store.name} · {why}
        </small>
      </Link>
      {onCancel ? (
        <button className="sh-bk-btn ghost" disabled={busy} onClick={onCancel}>
          取消
        </button>
      ) : (
        <Pill tone={toneOf(b)}>{b.status_name}</Pill>
      )}
    </div>
  );
}

/** 还没回来：今天的号一行、预约三行，和真实的同一种卡片 */
function VisitsSkeleton() {
  const rows = (widths: string[]) => (
    <div className="sh-bk">
      {widths.map((w) => (
        <div key={w} className="sh-bk-row">
          <Sk w={36} h={36} r={10} />
          <span className="sh-bk-tx">
            <Sk w={w} h={17} r={6} style={{ margin: '2px 0' }} />
            <Sk w="40%" h={13} r={5} />
          </span>
          <Sk w={56} h={22} r={11} />
        </div>
      ))}
    </div>
  );
  return (
    <Skeleton>
      <h2 className="r-sec-title">今天的号</h2>
      {rows(['52%'])}
      <h2 className="r-sec-title">预约</h2>
      {rows(['66%', '58%', '62%'])}
    </Skeleton>
  );
}

/**
 * 我的预约排号（D-229）：今天在各家店取的号（叫到了、前面几位）、今天起的预约（能取消；店里取消的看得到原因）、以前的预约。
 * 店里叫号、取消预约、预约当天早上，「消息」里也会收到一条（docs/rules/shop.md「居民收到的消息」）。
 */
export default function Bookings() {
  const [v, reload, error] = useLoad(getMyVisits);
  useShopLive(reload);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const cancel = (b: MyBooking) => {
    setBusy(true);
    cancelBooking(b.id)
      .then(
        () => {
          toast('预约取消了');
          reload();
        },
        (e: Error) => toast(e.message, 'err'),
      )
      .finally(() => setBusy(false));
  };
  const empty = v && !v.tickets.length && !v.upcoming.length && !v.past.length;
  return (
    <div className="r-page sh-page">
      <NavBar title="我的预约排号" />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!v && !error && <VisitsSkeleton />}
        {empty && (
          <div className="r-state">
            还没有排号和预约
            <p>店铺页里开了排号、预约的店，可以取号或约时段</p>
          </div>
        )}
        {v && v.tickets.length > 0 && (
          <>
            <h2 className="r-sec-title">今天的号</h2>
            <div className="sh-bk">
              {v.tickets.map((t) => (
                <TicketRow key={t.id} t={t} />
              ))}
            </div>
          </>
        )}
        {v && v.upcoming.length > 0 && (
          <>
            <h2 className="r-sec-title">预约</h2>
            <div className="sh-bk">
              {v.upcoming.map((b) => (
                <BookingRow
                  key={b.id}
                  b={b}
                  busy={busy}
                  onCancel={b.status === 'booked' ? () => cancel(b) : undefined}
                />
              ))}
            </div>
          </>
        )}
        {v && v.past.length > 0 && (
          <>
            <h2 className="r-sec-title">以前的</h2>
            <div className="sh-bk">
              {v.past.map((b) => (
                <BookingRow key={b.id} b={b} busy={busy} />
              ))}
            </div>
          </>
        )}
        {v && !empty && <p className="sh-foot">店里叫号、取消预约，预约当天早上，「消息」里都会告诉你。</p>}
      </div>
    </div>
  );
}
