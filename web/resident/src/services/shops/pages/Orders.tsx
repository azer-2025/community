import { CalendarClock, ChevronRight, TicketPercent } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { useShopLive } from '../../../lib/shop-live';
import { getOrders, OPEN, type Order, yuan } from '../api';
import { BASE } from './Home';

export const toneOf = (o: Order) =>
  o.status === 'cancelled' ? 'gray' : o.status === 'done' ? 'green' : o.status === 'ready' ? 'orange' : 'blue';

/** 「11月11日 08:05」 */
export function when(iso: string): string {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 订单还没回来：五张订单卡（店名+状态胶囊、买了什么、单号·方式·时间+金额） */
function OrdersSkeleton() {
  return (
    <Skeleton className="sh-list">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="sh-ord">
          <span className="sh-ord-h">
            <Sk w={['38%', '46%', '34%', '52%', '40%'][i]} h={17} r={6} style={{ margin: '3px 0' }} />
            <span style={{ flex: 1 }} />
            <Sk w={56} h={22} r={11} />
          </span>
          <Sk w={['42%', '36%', '70%', '30%', '48%'][i]} h={15} r={5} style={{ margin: '3px 0' }} />
          <span className="sh-ord-f">
            <Sk w="54%" h={13} r={5} />
            <span style={{ flex: 1 }} />
            <Sk w={44} h={17} r={6} />
            <ChevronRight size={16} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

/** 我的订单：进行中的在前，最近 30 单 */
export default function Orders() {
  const [orders, reload, error] = useLoad(getOrders);
  useShopLive(reload);
  const sorted =
    orders && [...orders].sort((a, b) => Number(OPEN.includes(b.status)) - Number(OPEN.includes(a.status)));
  return (
    <div className="r-page sh-page">
      <NavBar
        title="我的订单"
        right={
          <span className="sh-icons">
            <Link className="sh-icon" to={`${BASE}/bookings`} aria-label="我的预约排号">
              <CalendarClock size={22} strokeWidth={1.8} />
            </Link>
            <Link className="sh-icon" to={`${BASE}/coupons`} aria-label="我的券">
              <TicketPercent size={22} strokeWidth={1.8} />
            </Link>
          </span>
        }
      />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!orders && !error && <OrdersSkeleton />}
        {orders?.length === 0 && <div className="r-state">还没在周边好店下过单</div>}
        <div className="sh-list">
          {sorted?.map((o) => (
            <Link key={o.id} className="sh-ord" to={`${BASE}/orders/${o.id}`}>
              <span className="sh-ord-h">
                <b>{o.store.name}</b>
                <Pill tone={o.need_pay ? 'orange' : toneOf(o)}>{o.need_pay ? '待付款' : o.status_name}</Pill>
              </span>
              <span className="sh-ord-items">{o.items.map((x) => `${x.name}×${x.qty}`).join('、')}</span>
              <span className="sh-ord-f">
                <small>
                  {o.no} · {o.mode_name} · {when(o.created_at)}
                </small>
                <b>{yuan(o.pay_fen)}</b>
                <ChevronRight size={16} />
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
