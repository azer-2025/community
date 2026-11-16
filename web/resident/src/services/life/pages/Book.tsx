import { CalendarCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { book, getDays, getServices, getSlots, type LifeOrder, minutesText, rmb } from '../api';
import { CatIcon } from '../look';

const WEEK = '日一二三四五六';
/** 今天、明天、后天，再往后写星期几（d 是北京时间的日期 2026-11-12） */
const dayName = (i: number, d: string) =>
  ['今天', '明天', '后天'][i] ?? `周${WEEK[new Date(`${d}T12:00:00Z`).getUTCDay()]}`;

/** 北京时间的日期和钟点：从草稿链接带来的 at（2026-11-12T10:00+08:00）取出来预选 */
function pickFrom(at: string | null): { day: string; hour: number } | null {
  if (!at) return null;
  const m = at.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):00/);
  return m ? { day: m[1], hour: Number(m[2]) } : null;
}

/** 这一天的钟点还没回来：四列钟点格（几点、剩几位） */
function HoursSkeleton() {
  return (
    <Skeleton className="lf-hours">
      {Array.from({ length: 12 }, (_, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
        <Sk key={k} w="100%" h={54} r={12} />
      ))}
    </Skeleton>
  );
}

/** 服务和可约日子还没回来：服务头卡（图标、服务名、品类·时长、价格）、口碑入口、「哪天上门」一排日子、「几点上门」钟点格 */
function BookSkeleton() {
  return (
    <Skeleton>
      <div className="r-card lf-head">
        <Sk w={52} h={52} r={17} />
        <span className="lf-t">
          <Sk w="62%" h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w="50%" h={13} r={5} style={{ margin: '2px 0' }} />
        </span>
        <span className="lf-p">
          <Sk w={34} h={12} r={4} style={{ marginBottom: 4 }} />
          <Sk w={64} h={26} r={7} />
        </span>
      </div>
      <Sk h={42} r={12} className="lf-sk-entry" />
      <div className="lf-st">哪天上门</div>
      <div className="lf-days">
        {Array.from({ length: 5 }, (_, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
          <Sk key={k} w={64} h={58} r={12} />
        ))}
      </div>
      <div className="lf-st">几点上门</div>
      <div className="lf-hours">
        {Array.from({ length: 12 }, (_, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
          <Sk key={k} w="100%" h={54} r={12} />
        ))}
      </div>
    </Skeleton>
  );
}

/**
 * 预约（B3-39、B3-40）：选日子（7 天里每天还有几个钟点能约）→ 选整点（每个钟点剩几个位，约满的不能选）→
 * 下单付款。付好了平台才派单；没付的单 30 分钟内可以在订单里接着付。
 */
export default function Book() {
  const [params] = useSearchParams();
  const service = params.get('service') ?? '';
  const preset = pickFrom(params.get('at'));
  const navigate = useNavigate();
  const toast = useToast();
  const [catalog, , catalogError] = useLoad(() => getServices());
  const [days, reloadDays, daysError] = useLoad(() => getDays(service), [service]);
  const [day, setDay] = useState(preset?.day ?? '');
  const [hour, setHour] = useState<number | null>(preset?.hour ?? null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<{ order: LifeOrder; pay: Payment } | null>(null);
  const s = catalog?.items.find((x) => x.service === service);

  useEffect(() => {
    if (!day && days) setDay((days.days.find((d) => d.open > 0) ?? days.days[0]).day);
  }, [days, day]);
  const [slots, reloadSlots, slotsError] = useLoad(
    () => (day ? getSlots(service, day) : Promise.resolve(null)),
    [service, day],
  );
  const slot = useMemo(() => slots?.slots.find((x) => x.hour === hour && x.ok), [slots, hour]);
  const error = catalogError || daysError || slotsError;
  const pay = s ? (s.offer?.pay ?? s.price) : 0;

  const submit = () => {
    if (!slot) return;
    setBusy(true);
    book(service, slot.at).then(
      (r) => {
        setBusy(false);
        navigator.vibrate?.(12);
        setPaying(r);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message);
        reloadSlots();
        reloadDays();
      },
    );
  };

  return (
    <div className="r-page lf">
      <NavBar title="预约上门" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reloadSlots} />
        ) : !catalog || !days ? (
          <BookSkeleton />
        ) : !s ? (
          <ErrorState message={`没有「${service}」这项服务`} />
        ) : !s.available ? (
          <ErrorState message={`「${service}」还没有服务商入驻，暂时约不了`} />
        ) : (
          <>
            <div className="r-card lf-head">
              <CatIcon category={s.category} size={52} />
              <span className="lf-t">
                <b>{s.service}</b>
                <small>
                  {s.category} · {minutesText(s.minutes)}
                </small>
              </span>
              <span className="lf-p big">
                {s.offer && <s>¥{rmb(s.price)}</s>}
                <b>
                  <i>¥</i>
                  {rmb(pay)}
                </b>
              </span>
            </div>
            <Link to={`/s/life/compare/${encodeURIComponent(s.category)}`} className="lf-cmp-entry">
              <Emoji e="⚖️" size={20} />
              <span>看看{s.category}的服务商口碑</span>
            </Link>

            <div className="lf-st">哪天上门</div>
            <div className="lf-days">
              {days.days.map((d, i) => (
                <button
                  key={d.day}
                  className={d.day === day ? 'on' : ''}
                  disabled={d.open === 0}
                  onClick={() => {
                    setDay(d.day);
                    setHour(null);
                  }}
                >
                  <b>{dayName(i, d.day)}</b>
                  <small>{d.open ? `${Number(d.day.slice(5, 7))}/${Number(d.day.slice(8))}` : '约满'}</small>
                </button>
              ))}
            </div>
            <div className="lf-st">几点上门</div>
            {!slots ? (
              <HoursSkeleton />
            ) : (
              <div className="lf-hours" key={day}>
                {slots.slots.map((x) => (
                  <button
                    key={x.hour}
                    className={x.hour === hour && x.ok ? 'on' : ''}
                    disabled={!x.ok}
                    onClick={() => setHour(x.hour)}
                  >
                    <b>{String(x.hour).padStart(2, '0')}:00</b>
                    <small>{x.ok ? `剩 ${x.left} 位` : x.left === 0 ? '约满' : x.reason || '不可约'}</small>
                  </button>
                ))}
              </div>
            )}

            <dl className="r-card lf-facts">
              {s.offer && (
                <div>
                  <dt>优惠</dt>
                  <dd>
                    {s.offer.note}，原价 ¥{rmb(s.price)}，省 ¥{rmb(s.offer.off)}
                  </dd>
                </div>
              )}
              <div>
                <dt>派单</dt>
                <dd>付好款后系统派给评分高、手上不忙的一家，2 小时没人接单自动退款</dd>
              </div>
              <div>
                <dt>取消</dt>
                <dd>接单前取消全额退；接单后离上门不到 24 小时退 80%；师傅上门后不能取消</dd>
              </div>
            </dl>
          </>
        )}
      </div>
      {s?.available && (
        <div className="lf-foot">
          <Button block loading={busy} disabled={!slot} onClick={submit}>
            <CalendarCheck size={18} />
            {slot
              ? `${dayName(days?.days.findIndex((d) => d.day === day) ?? 0, day)} ${String(hour).padStart(2, '0')}:00 · 去付款 ¥${rmb(pay)}`
              : '先选上门时间'}
          </Button>
        </div>
      )}
      {paying && (
        <PaySheet
          payment={paying.pay}
          onPaid={() => navigate(`/s/life/orders/${paying.order.no}`, { replace: true })}
          onClose={() => navigate(`/s/life/orders/${paying.order.no}`, { replace: true })}
        />
      )}
    </div>
  );
}
