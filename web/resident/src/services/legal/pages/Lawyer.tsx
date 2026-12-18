import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import {
  type Booking,
  book,
  bookingStatus,
  cancelBooking,
  dayText,
  getBookings,
  getMeta,
  getSlots,
  isBookingActive,
  slotStarted,
} from '../api';

const TONE = { booked: 'blue', cancelled: 'gray', done: 'green' } as const;

/** 坐班时间还没回来：说明卡（坐班日、地点）+ 预约卡（场景胶囊、两天的时段格、联系方式几项） */
function LawyerSkeleton() {
  return (
    <Skeleton>
      <section className="lg-hero small lg-sk-hero">
        <h2>社区律师免费当面咨询</h2>
        <Sk w="76%" h={15} r={5} style={{ marginTop: 14 }} />
        <Sk w="58%" h={15} r={5} style={{ marginTop: 10, marginBottom: 4 }} />
      </section>
      <section className="lg-card">
        <h3 className="lg-card-t">1. 什么方面的事</h3>
        <div className="legal-chips">
          {[62, 62, 62, 62, 62, 92, 92].map((w, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
            <Sk key={k} w={w} h={36} r={18} />
          ))}
        </div>
        <h3 className="lg-card-t">2. 选时间</h3>
        <div className="lg-days">
          {[0, 1].map((d) => (
            <div key={d} className="legal-day">
              <Sk w={110} h={15} r={5} style={{ margin: '3px 0' }} />
              <div className="lg-slots">
                {[0, 1, 2].map((k) => (
                  <Sk key={k} w="100%" h={44} r={12} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <h3 className="lg-card-t">3. 联系方式和事情经过</h3>
        <Sk w="100%" h={48} r={12} />
      </section>
    </Skeleton>
  );
}

/** 转人工律师：社区律师坐班时间里选一个时段，留电话和事情经过；看、取消我的预约。 */
export default function Lawyer() {
  const [params] = useSearchParams();
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getSlots(), getBookings()]));
  const [scene, setScene] = useState(params.get('scene') ?? '');
  const [pick, setPick] = useState<{ day: string; slot: string } | null>(null);
  const [phone, setPhone] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);

  if (error)
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="转人工律师" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="转人工律师" />
        <div className="r-scroll">
          <LawyerSkeleton />
        </div>
      </div>
    );
  const [meta, offered, bookings] = data;
  const days = offered
    .map((day) => ({ ...day, slots: day.slots.filter((slot) => !slotStarted(day.day, slot.slot)) }))
    .filter((day) => day.slots.length > 0);
  const active = bookings.find(isBookingActive);

  const submit = async () => {
    if (!pick) return;
    if (slotStarted(pick.day, pick.slot)) {
      setPick(null);
      reload();
      toast('这个时段已开始，请换一个未来时段', 'err');
      return;
    }
    setBusy(true);
    try {
      await book({ scene, ...pick, phone, summary: summary.trim(), case_id: Number(params.get('case')) || null });
      toast('预约申请已登记，尚未获律师确认');
      setPick(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (b: Booking) => {
    try {
      await cancelBooking(b.id);
      toast('预约取消了');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page legal-page bl-page">
      <BillsHeader title="转人工律师" />
      <div className="r-scroll">
        <section className="lg-hero small">
          <h2>社区律师免费当面咨询</h2>
          <p>
            每{meta.lawyer.weekdays.join('、')}下午坐班，一次约一个小时。
            <br />
            <Emoji e="📍" size={15} /> {meta.lawyer.place}
          </p>
        </section>

        {active ? (
          <section className="lg-card">
            <div className="lg-booked-big">
              <Emoji e="📅" size={24} tile={44} color="var(--lg)" />
              <span>
                <b>
                  {dayText(active.day)} 周{active.weekday} {active.slot}
                </b>
                <small>
                  {bookingStatus(active)} · {active.scene_name} · {active.place}
                </small>
              </span>
            </div>
            <p className="legal-muted">
              本平台仅登记此申请，不能代律师确认出席。请先向社区服务室核实，再安排到访；如不需要，请在时段开始前取消。
            </p>
            <Button kind="ghost" block onClick={() => void cancel(active)}>
              取消预约
            </Button>
          </section>
        ) : (
          <section className="lg-card">
            <h3 className="lg-card-t">1. 什么方面的事</h3>
            <div className="legal-chips">
              {meta.scenes.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={scene === s.key ? 'on' : ''}
                  onClick={() => setScene(s.key)}
                >
                  {s.name}
                </button>
              ))}
            </div>
            <h3 className="lg-card-t">2. 选时间</h3>
            {days.length === 0 ? (
              <p className="legal-muted">最近两周律师没有坐班时间，过几天再来看看。</p>
            ) : (
              <div className="lg-days">
                {days.map((d) => (
                  <div key={d.day} className="legal-day">
                    <b>
                      {dayText(d.day)} 周{d.weekday}
                      {d.today && <small> 今天</small>}
                    </b>
                    <div className="lg-slots">
                      {d.slots.map((s) => {
                        const on = pick?.day === d.day && pick.slot === s.slot;
                        return (
                          <button
                            key={s.slot}
                            type="button"
                            disabled={!s.free}
                            className={on ? 'on' : ''}
                            onClick={() => setPick({ day: d.day, slot: s.slot })}
                          >
                            {s.slot}
                            {!s.free && <small>已约满</small>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <h3 className="lg-card-t">3. 联系方式和事情经过</h3>
            <div className="lg-form flat">
              <label>
                <span>手机号</span>
                <input
                  inputMode="tel"
                  maxLength={11}
                  value={phone}
                  placeholder="律师有事会打这个电话"
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                />
              </label>
              <label>
                <span>简单说说事情（选填）</span>
                <textarea rows={3} maxLength={500} value={summary} onChange={(e) => setSummary(e.target.value)} />
              </label>
            </div>
            <Button
              block
              loading={busy}
              disabled={!scene || !pick || phone.length !== 11}
              onClick={() => void submit()}
            >
              提交预约申请
            </Button>
          </section>
        )}

        {bookings.length > 0 && (
          <>
            <h3 className="lg-h3">我的预约</h3>
            <div className="legal-list">
              {bookings.map((b) => (
                <div key={b.id} className="legal-row">
                  <span>
                    <b>
                      {dayText(b.day)} 周{b.weekday} {b.slot}
                    </b>
                    <small>{b.scene_name}</small>
                  </span>
                  <Pill tone={TONE[b.status]}>{bookingStatus(b)}</Pill>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
