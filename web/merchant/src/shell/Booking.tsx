import { BellRing, CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import {
  type BookingPage,
  type BookingSetting,
  type Booking as BookingT,
  bookingAct,
  callNext,
  getBooking,
  queueAct,
  saveBookingSetting,
} from '../api/shop';
import { useShopLive } from '../api/shopLive';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const OPEN = ['waiting', 'called'];
/** 「2026-11-13」→「今天」「明天」「11月15日」 */
function dayName(iso: string, days: string[]): string {
  const i = days.indexOf(iso);
  if (i === 0) return '今天';
  if (i === 1) return '明天';
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

/**
 * 预约排号（D-222，docs/rules/shop.md「预约排号」）：排号（今天的号，叫下一位、到店、过号）、预约（选一天看谁约了几点，
 * 标到店、没来、取消要写原因）。店长在最下面开排号、开预约，设一格多长、约几位；店员只管本门店，改不了设置。
 */
export function Booking({ back }: { back: () => void }) {
  const { owner } = useHome();
  const toast = useToast();
  const [page, setPage] = useState<BookingPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getBooking().then(setPage, (e: unknown) => setError(errorText(e)));
  }, []);
  useShopLive(() => {
    getBooking(page?.store_id, page?.day).then(setPage, (e: unknown) => setError(errorText(e)));
  });
  const run = (p: Promise<BookingPage>, done?: string) => {
    setBusy(true);
    p.then(
      (x) => {
        setPage(x);
        if (done) toast(done);
      },
      (e: unknown) => toast(errorText(e)),
    ).finally(() => setBusy(false));
  };
  const load = (store_id: number, day?: string) => run(getBooking(store_id, day));

  const s = page?.setting;
  const open = page?.queue.filter((t) => OPEN.includes(t.status)) ?? [];
  const done = (page?.queue.length ?? 0) - open.length;
  const calling = page?.queue.filter((t) => t.status === 'called').at(-1);

  return (
    <SubPage title="预约排号" back={back}>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!page && !error && <i className="sk mc-score-sk" />}
      {page && s && (
        <>
          <StorePicker stores={page.stores} value={page.store_id} all={false} onChange={(id) => id && load(id)} />
          <div className="dm-sec">
            <b>排号</b>
            <span>{s.queue_on ? `今天 ${page.queue.length} 个号` : '没开'}</span>
          </div>
          {s.queue_on ? (
            <>
              <div className="mc-q-now">
                <span>
                  <small>正在叫</small>
                  <b>{calling ? `${calling.no} 号` : '—'}</b>
                </span>
                <span>
                  <small>还在等</small>
                  <b>
                    {open.filter((t) => t.status === 'waiting').length}
                    <em>位</em>
                  </b>
                </span>
                <button
                  className="dm-btn"
                  disabled={busy || !open.some((t) => t.status === 'waiting')}
                  onClick={() => run(callNext(page.store_id))}
                >
                  <BellRing size={16} />
                  叫下一位
                </button>
              </div>
              <div className="dm-group">
                {open.length === 0 && <div className="dm-empty">现在没人在排</div>}
                {open.map((t) => (
                  <div key={t.id} className="mc-q-row">
                    <b className={t.status === 'called' ? 'on' : ''}>{t.no}</b>
                    <span className="mc-q-tx">
                      <span>{t.status_name}</span>
                      <small>{t.who}</small>
                    </span>
                    <button className="dm-btn dm-btn-s" disabled={busy} onClick={() => run(queueAct(t.id, 'serve'))}>
                      到店了
                    </button>
                    <button
                      className="dm-btn dm-btn-s dm-btn-l"
                      disabled={busy}
                      onClick={() => run(queueAct(t.id, 'skip'))}
                    >
                      过号
                    </button>
                  </div>
                ))}
              </div>
              {done > 0 && <p className="mc-cp-tip">今天已经处理了 {done} 个号（到店、过号、居民不排了）。</p>}
            </>
          ) : (
            <p className="mc-cp-tip">
              开了排号，居民在周边好店的店铺页取号，看得到前面还有几位。
              {owner ? '在最下面「设置」里开。' : '要店长来开。'}
            </p>
          )}

          <div className="dm-sec">
            <b>预约</b>
            <span>{s.booking_on ? `每格 ${s.slot_minutes} 分钟、${s.slot_capacity} 位` : '没开'}</span>
          </div>
          {s.booking_on || page.bookings.length > 0 ? (
            <>
              <div className="dm-chips mc-stores">
                {page.days.map((d) => (
                  <button
                    key={d}
                    className={`dm-chip${page.day === d ? ' on' : ''}`}
                    onClick={() => load(page.store_id, d)}
                  >
                    {dayName(d, page.days)}
                  </button>
                ))}
              </div>
              <p className="mc-cp-tip">
                {dayName(page.day, page.days)}约了 {page.bookings.filter((b) => b.status !== 'cancelled').length}{' '}
                位，还能约的时段 {page.slots.filter((x) => x.left > 0 && !x.past).length} 个。
              </p>
              <div className="dm-group">
                {page.bookings.length === 0 && <div className="dm-empty">这天还没人约</div>}
                {page.bookings.map((b) => (
                  <BookingRow key={b.id} b={b} busy={busy} run={run} />
                ))}
              </div>
            </>
          ) : (
            <p className="mc-cp-tip">
              开了预约，居民在店铺页选哪天几点到店，按营业时间分格。{owner ? '在最下面「设置」里开。' : '要店长来开。'}
            </p>
          )}
          {owner && <Settings page={page} busy={busy} run={run} />}
        </>
      )}
    </SubPage>
  );
}

function BookingRow({
  b,
  busy,
  run,
}: {
  b: BookingT;
  busy: boolean;
  run: (p: Promise<BookingPage>, done?: string) => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const live = b.status === 'booked';
  return (
    <div className="mc-bk">
      <div className="mc-bk-h">
        <span className="dm-tile dm-c" style={tone(live ? TONE.indigo : TONE.gray)}>
          <CalendarClock size={16} />
        </span>
        <span className="mc-q-tx">
          <span>
            {b.slot} · {b.who}
          </span>
          <small>
            {b.note || '没写备注'}
            {b.cancel_reason && ` · ${b.cancelled_by === 'merchant' ? '店里取消' : '居民取消'}：${b.cancel_reason}`}
            {b.status === 'cancelled' && !b.cancel_reason && ' · 居民取消了'}
          </small>
        </span>
        <span className={`mc-badge${live ? '' : ' off'}`}>{b.status_name}</span>
      </div>
      {live && reason === null && (
        <div className="mc-bk-act">
          <button className="dm-btn dm-btn-s" disabled={busy} onClick={() => run(bookingAct(b.id, 'arrive'))}>
            到店了
          </button>
          <button className="dm-btn dm-btn-s dm-btn-l" disabled={busy} onClick={() => run(bookingAct(b.id, 'no_show'))}>
            没来
          </button>
          <button className="dm-btn dm-btn-s dm-btn-l" disabled={busy} onClick={() => setReason('')}>
            取消
          </button>
        </div>
      )}
      {live && reason !== null && (
        <div className="mc-bk-act">
          <input
            className="mk-edit"
            value={reason}
            maxLength={60}
            placeholder="取消原因，居民会看到"
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            className="dm-btn dm-btn-s"
            disabled={busy || !reason.trim()}
            onClick={() => run(bookingAct(b.id, 'cancel', reason), '已取消，居民看得到原因')}
          >
            确认取消
          </button>
          <button className="dm-btn dm-btn-s dm-btn-l" onClick={() => setReason(null)}>
            不取消
          </button>
        </div>
      )}
    </div>
  );
}

function Settings({
  page,
  busy,
  run,
}: {
  page: BookingPage;
  busy: boolean;
  run: (p: Promise<BookingPage>, done?: string) => void;
}) {
  const [s, setS] = useState<BookingSetting>(page.setting);
  useEffect(() => setS(page.setting), [page.setting]);
  const changed = JSON.stringify(s) !== JSON.stringify(page.setting);
  const onOff = (k: 'queue_on' | 'booking_on', label: string) => (
    <div className="mc-bs-row">
      <span>{label}</span>
      <div className="dm-chips">
        {[true, false].map((v) => (
          <button
            key={String(v)}
            className={`dm-chip${s[k] === v ? ' on' : ''}`}
            onClick={() => setS({ ...s, [k]: v })}
          >
            {v ? '开' : '关'}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <>
      <div className="dm-sec">
        <b>设置</b>
        <span>店长改</span>
      </div>
      <div className="dm-group mc-bs">
        {onOff('queue_on', '排号')}
        {onOff('booking_on', '预约')}
        {s.booking_on && (
          <>
            <div className="mc-bs-row">
              <span>一格多长</span>
              <div className="dm-chips">
                {page.limits.slot_minutes.map((m) => (
                  <button
                    key={m}
                    className={`dm-chip${s.slot_minutes === m ? ' on' : ''}`}
                    onClick={() => setS({ ...s, slot_minutes: m })}
                  >
                    {m} 分钟
                  </button>
                ))}
              </div>
            </div>
            <div className="mc-bs-row">
              <span>一格约几位</span>
              <div className="mc-step">
                <button
                  aria-label="少一位"
                  disabled={s.slot_capacity <= 1}
                  onClick={() => setS({ ...s, slot_capacity: s.slot_capacity - 1 })}
                >
                  −
                </button>
                <b>{s.slot_capacity}</b>
                <button
                  aria-label="多一位"
                  disabled={s.slot_capacity >= page.limits.capacity_max}
                  onClick={() => setS({ ...s, slot_capacity: s.slot_capacity + 1 })}
                >
                  +
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      <p className="mc-cp-tip">
        预约按「门店与店员」里填的营业时间分格，居民能约今天起 {page.limits.book_days}{' '}
        天。关掉以后，已经约了的照常有效。
      </p>
      <button
        className="dm-btn dm-btn-l mc-cmore"
        disabled={busy || !changed}
        onClick={() => run(saveBookingSetting(page.store_id, s), '设置存好了')}
      >
        {changed ? '保存设置' : '设置没改'}
      </button>
    </>
  );
}
