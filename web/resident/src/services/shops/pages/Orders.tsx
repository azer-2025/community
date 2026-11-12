import { ChevronRight, TicketPercent } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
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

/** 我的订单：进行中的在前，最近 30 单 */
export default function Orders() {
  const [orders, reload, error] = useLoad(getOrders);
  const sorted =
    orders && [...orders].sort((a, b) => Number(OPEN.includes(b.status)) - Number(OPEN.includes(a.status)));
  return (
    <div className="r-page sh-page">
      <NavBar
        title="我的订单"
        right={
          <Link className="sh-icon" to={`${BASE}/coupons`} aria-label="我的券">
            <TicketPercent size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!orders && !error && <Loading />}
        {orders?.length === 0 && <div className="r-state">还没在周边好店下过单</div>}
        <div className="sh-list">
          {sorted?.map((o) => (
            <Link key={o.id} className="sh-ord" to={`${BASE}/orders/${o.id}`}>
              <span className="sh-ord-h">
                <b>{o.store.name}</b>
                <Pill tone={toneOf(o)}>{o.status_name}</Pill>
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
