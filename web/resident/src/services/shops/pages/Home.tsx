import { BellRing, ChevronRight, ClipboardList, Clock, MapPin, Store, TicketPercent } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import {
  getInbox,
  getMyCoupons,
  getOrders,
  getPosts,
  getShops,
  getSubscribe,
  OPEN,
  type Shop,
  setSubscribe,
  stateLine,
} from '../api';
import { PostCard, useSeen } from './Posts';

export const BASE = '/s/shops';

/**
 * 周边好店首页：进行中的订单在最上面，领了能用的券（D-219）；推给我的商户消息；店铺动态（商户发布的内容，D-216）；
 * 社区周边能下单的店（能下单的排前面）；最下面是「接收周边商户消息」开关（默认关，B4-54）。
 */
export default function Home() {
  const [shops, reload, error] = useLoad(getShops);
  const [orders] = useLoad(getOrders);
  const [posts, , postsError] = useLoad(() => getPosts());
  const [inbox] = useLoad(getInbox);
  const [coupons] = useLoad(getMyCoupons);
  const usable = coupons?.filter((c) => c.state === 'usable').length ?? 0;
  const open = orders?.filter((o) => OPEN.includes(o.status)) ?? [];
  const unread = inbox?.filter((p) => !p.opened) ?? [];
  // 推给你的已经在上面了，店铺动态里不再重复
  const feed = posts?.filter((p) => !unread.slice(0, 3).some((u) => u.id === p.id)).slice(0, 6);
  useSeen(feed);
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
        {usable > 0 && (
          <Link className="sh-live sh-live-cp" to={`${BASE}/coupons`}>
            <span className="sh-live-no">
              <TicketPercent size={20} />
            </span>
            <span className="sh-live-tx">
              <b>我的券 · {usable} 张能用</b>
              <small>在那家店下单时自动用省钱最多的一张</small>
            </span>
            <ChevronRight size={18} />
          </Link>
        )}
        {unread.length > 0 && (
          <>
            <h2 className="r-sec-title">推给你的</h2>
            <div className="sh-posts">
              {unread.slice(0, 3).map((p) => (
                <PostCard key={p.id} post={p} />
              ))}
            </div>
          </>
        )}
        {(feed?.length ?? 0) > 0 && (
          <>
            <h2 className="r-sec-title">店铺动态</h2>
            <div className="sh-posts">
              {feed?.map((p) => (
                <PostCard key={p.id} post={p} />
              ))}
            </div>
          </>
        )}
        {postsError && <p className="sh-foot">店铺动态没读出来：{postsError}</p>}
        <h2 className="r-sec-title">社区周边的店</h2>
        {error && <ErrorState message={error} onRetry={reload} />}
        {!shops && !error && <Loading />}
        {shops?.length === 0 && <div className="r-state">周边还没有商户入驻</div>}
        <div className="sh-list">
          {shops?.map((s) => (
            <ShopCard key={s.id} shop={s} />
          ))}
        </div>
        <Subscribe />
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

/** 「接收周边商户消息」：默认关；打开后商家的上新、活动会推过来，每户每周最多 2 条（docs/rules/marketing.md「社区推送」） */
function Subscribe() {
  const toast = useToast();
  const [state, reload, error] = useLoad(getSubscribe);
  const [busy, setBusy] = useState(false);
  const flip = () => {
    if (!state) return;
    setBusy(true);
    setSubscribe(!state.on).then(
      (r) => {
        setBusy(false);
        reload();
        toast(r.on ? '打开了，商家有上新、活动会告诉你' : '关了，不再收商家消息');
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof Error ? e.message : String(e));
      },
    );
  };
  return (
    <div className="sh-sub">
      <span className="sh-shop-ic" aria-hidden>
        <BellRing size={22} strokeWidth={1.7} />
      </span>
      <span className="sh-sub-tx">
        <b>接收周边商户消息</b>
        <small>{error ? `没读出来：${error}` : '商家的上新、活动推给你，每户每周最多 2 条'}</small>
      </span>
      <button
        role="switch"
        aria-checked={!!state?.on}
        aria-label="接收周边商户消息"
        className={`sh-switch${state?.on ? ' on' : ''}`}
        disabled={!state || busy}
        onClick={flip}
      >
        <i />
      </button>
    </div>
  );
}
