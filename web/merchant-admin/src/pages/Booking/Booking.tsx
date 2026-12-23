import { BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import {
  type BookingPage,
  type Booking as BookingRow,
  type BookingSetting,
  bookingAct,
  callNext,
  getBooking,
  queueAct,
  saveBookingSetting,
} from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import { Badge, Card, Empty, Field, Loading, Modal, PageHead, Presence, useToast } from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './booking.css';

const OPEN = ['waiting', 'called'];
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : '操作没有成功');

function dayName(iso: string, days: string[]): string {
  const i = days.indexOf(iso);
  if (i === 0) return '今天';
  if (i === 1) return '明天';
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

/** 预约排号：今天的排号（叫下一位、到店、过号）、预约（标到店、没来、取消），店长在下面改设置。 */
export default function Booking() {
  const { me } = useSession();
  const toast = useToast();
  const [page, setPage] = useState<BookingPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState<BookingRow | null>(null);
  const [reason, setReason] = useState('');
  const owner = me.user.role === 'owner';

  useEffect(() => {
    getBooking().then(setPage, (e: unknown) => setError(errorText(e)));
  }, []);
  const reload = () => {
    getBooking(page?.store_id, page?.day).then(setPage, (e: unknown) => setError(errorText(e)));
  };
  useShopLive(reload);

  const run = (p: Promise<BookingPage>, done?: string) => {
    setBusy(true);
    p.then(
      (x) => {
        setPage(x);
        if (done) toast(done);
      },
      (e: unknown) => toast(errorText(e), 'err'),
    ).finally(() => setBusy(false));
  };
  const load = (storeId: number, day?: string) => run(getBooking(storeId, day));

  if (!page) {
    if (error)
      return (
        <div className="page">
          <PageHead title="到店排队" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={() => getBooking().then(setPage, () => undefined)}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  const s = page.setting;
  const open = page.queue.filter((t) => OPEN.includes(t.status));
  const done = page.queue.length - open.length;
  const calling = page.queue.filter((t) => t.status === 'called').at(-1);
  const waiting = open.filter((t) => t.status === 'waiting').length;

  return (
    <div className="page">
      <PageHead
        title="到店排队"
        sub="居民在周边好店店铺页取号或预约，取号、退号和商户叫号会实时同步；这里叫号、标到店、处理过号。"
        actions={
          page.stores.length > 1 ? (
            <select className="input sm" value={page.store_id} onChange={(e) => load(Number(e.target.value))}>
              {page.stores.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">正在叫</span>
          <strong>{calling ? `${calling.no} 号` : '—'}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">还在等</span>
          <strong>
            {waiting}
            <small>位</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">今天已处理</span>
          <strong>
            {done}
            <small>个号</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">预约</span>
          <strong>{s.booking_on ? `每格 ${s.slot_minutes} 分钟` : '没开'}</strong>
        </div>
      </div>

      <Card
        title="排号"
        extra={
          <button
            className="btn sm primary"
            disabled={busy || !open.some((t) => t.status === 'waiting')}
            onClick={() => run(callNext(page.store_id), '已叫下一位')}
          >
            <BellRing size={15} /> 叫下一位
          </button>
        }
        pad={false}
      >
        {!s.queue_on ? (
          <Empty>排号没开。{owner ? '在页面最下面的「预约排号设置」里打开。' : '需要店长来开。'}</Empty>
        ) : open.length === 0 ? (
          <Empty>现在没人在排</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>号码</th>
                  <th>顾客</th>
                  <th>状态</th>
                  <th>取号时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {open.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <b>{t.no}</b>
                    </td>
                    <td>{t.who}</td>
                    <td>
                      <Badge tone={t.status === 'called' ? 'brand' : 'blue'}>{t.status_name}</Badge>
                    </td>
                    <td>{fmtTime(t.created_at)}</td>
                    <td className="booking-actions">
                      <button
                        className="btn sm"
                        disabled={busy}
                        onClick={() => run(queueAct(t.id, 'serve'), '已标到店')}
                      >
                        到店了
                      </button>
                      <button className="btn sm" disabled={busy} onClick={() => run(queueAct(t.id, 'skip'), '已过号')}>
                        过号
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="预约" pad={false}>
        {!s.booking_on && page.bookings.length === 0 ? (
          <Empty>预约没开。{owner ? '在页面最下面的「预约排号设置」里打开。' : '需要店长来开。'}</Empty>
        ) : (
          <>
            <div className="chips booking-days">
              {page.days.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`chip${page.day === d ? ' on' : ''}`}
                  onClick={() => load(page.store_id, d)}
                >
                  {dayName(d, page.days)}
                </button>
              ))}
            </div>
            {page.bookings.length === 0 ? (
              <Empty>这天还没人约</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>时段</th>
                      <th>顾客</th>
                      <th>备注</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.bookings.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <b>{b.slot}</b>
                        </td>
                        <td>{b.who}</td>
                        <td>
                          {b.note || <span className="muted">—</span>}
                          {b.cancel_reason && (
                            <div className="sub">
                              {b.cancelled_by === 'merchant' ? '店里取消' : '居民取消'}：{b.cancel_reason}
                            </div>
                          )}
                        </td>
                        <td>
                          <Badge tone={b.status === 'booked' ? 'blue' : b.status === 'arrived' ? 'green' : 'gray'}>
                            {b.status_name}
                          </Badge>
                        </td>
                        <td className="booking-actions">
                          {b.status === 'booked' ? (
                            <>
                              <button
                                className="btn sm"
                                disabled={busy}
                                onClick={() => run(bookingAct(b.id, 'arrive'), '已标到店')}
                              >
                                到店了
                              </button>
                              <button
                                className="btn sm"
                                disabled={busy}
                                onClick={() => run(bookingAct(b.id, 'no_show'), '已记没来')}
                              >
                                没来
                              </button>
                              <button
                                className="btn sm"
                                disabled={busy}
                                onClick={() => {
                                  setCancelling(b);
                                  setReason('');
                                }}
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <span className="muted small">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>

      {owner && <SettingsCard page={page} busy={busy} run={run} />}

      <Presence>
        {cancelling && (
          <Modal
            title="取消预约"
            onClose={() => setCancelling(null)}
            footer={
              <>
                <button className="btn" onClick={() => setCancelling(null)}>
                  再想想
                </button>
                <button
                  className="btn danger"
                  disabled={busy || !reason.trim()}
                  onClick={() => {
                    run(bookingAct(cancelling.id, 'cancel', reason.trim()), '已取消，居民看得到原因');
                    setCancelling(null);
                  }}
                >
                  确认取消
                </button>
              </>
            }
          >
            <Field label="取消原因" required hint="居民会看到这个原因">
              <input
                className="input"
                maxLength={60}
                placeholder="如：临时有事，今天无法接待"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function SettingsCard({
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

  return (
    <Card title="预约排号设置">
      <div className="booking-settings">
        <label className="switch-row">
          <input
            type="checkbox"
            className="switch"
            checked={s.queue_on}
            onChange={(e) => setS({ ...s, queue_on: e.target.checked })}
          />
          开排号：居民在店铺页取号
        </label>
        <label className="switch-row">
          <input
            type="checkbox"
            className="switch"
            checked={s.booking_on}
            onChange={(e) => setS({ ...s, booking_on: e.target.checked })}
          />
          开预约：居民选时段到店
        </label>
        <div className="form-grid">
          <Field label="每格多久" hint="按营业时间划分预约时段">
            <select
              className="input"
              value={s.slot_minutes}
              onChange={(e) => setS({ ...s, slot_minutes: Number(e.target.value) })}
            >
              {page.limits.slot_minutes.map((m) => (
                <option key={m} value={m}>
                  {m} 分钟
                </option>
              ))}
            </select>
          </Field>
          <Field label="每格几位" hint={`最多 ${page.limits.capacity_max} 位`}>
            <input
              className="input"
              type="number"
              min={1}
              max={page.limits.capacity_max}
              value={s.slot_capacity}
              onChange={(e) => setS({ ...s, slot_capacity: Number(e.target.value) })}
            />
          </Field>
        </div>
        <button
          className="btn primary"
          disabled={busy || !changed}
          onClick={() => run(saveBookingSetting(page.store_id, s), '预约排号设置已保存')}
        >
          保存设置
        </button>
      </div>
    </Card>
  );
}
