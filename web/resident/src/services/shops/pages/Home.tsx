import { ChevronRight, ClipboardList, Clock, MapPin, Store } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getOrders, getShops, OPEN, type Shop, stateLine } from '../api';

export const BASE = '/s/shops';

/** 周边好店首页：进行中的订单在最上面，下面是社区周边能下单的店（能下单的排前面） */
export default function Home() {
  const [shops, reload, error] = useLoad(getShops);
  const [orders] = useLoad(getOrders);
  const open = orders?.filter((o) => OPEN.includes(o.status)) ?? [];
  return (
    <div className="r-page sh-page">
      <NavBar
        title="周边好店"
        right={
          <Link className="sh-icon" to={`${BASE}/orders`} aria-label="我的订单">
            <ClipboardList size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll">
        {open.map((o) => (
          <Link key={o.id} className="sh-live" to={`${BASE}/orders/${o.id}`}>
            <span className="sh-live-no">{o.no}</span>
            <span className="sh-live-tx">
              <b>
                {o.store.name} · {o.status_name}
              </b>
              <small>{stateLine(o)}</small>
            </span>
            <ChevronRight size={18} />
          </Link>
        ))}
        <h2 className="r-sec-title">社区周边的店</h2>
        {error && <ErrorState message={error} onRetry={reload} />}
        {!shops && !error && <Loading />}
        {shops?.length === 0 && <div className="r-state">周边还没有商户入驻</div>}
        <div className="sh-list">
          {shops?.map((s) => (
            <ShopCard key={s.id} shop={s} />
          ))}
        </div>
        <p className="sh-foot">一期不在线付款：到店自提时付，送货上门送到时付。</p>
      </div>
    </div>
  );
}

function ShopCard({ shop }: { shop: Shop }) {
  const state = shop.paused ? '暂停营业' : shop.open_now ? '营业中' : '休息中';
  return (
    <Link className={`sh-shop${shop.open_now ? '' : ' off'}`} to={`${BASE}/store/${shop.id}`}>
      <span className="sh-shop-ic" aria-hidden>
        <Store size={24} strokeWidth={1.7} />
      </span>
      <span className="sh-shop-tx">
        <b>{shop.name}</b>
        <small>
          <em className={shop.open_now ? 'on' : ''}>{state}</em>
          {shop.category} · {shop.products} 样可买
        </small>
        <small>
          <span>
            <Clock size={13} />
            {shop.hours || '营业时间没填'}
          </span>
          <span>
            <MapPin size={13} />
            {shop.address}
          </span>
        </small>
      </span>
      <ChevronRight size={18} className="sh-chev" />
    </Link>
  );
}
