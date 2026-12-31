import { ChevronRight, ClipboardList, Clock, MapPin } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { useShopLive } from '../../../lib/shop-live';
import {
  dayWord,
  getInbox,
  getMyCoupons,
  getMyVisits,
  getOrders,
  getPosts,
  getShops,
  getSubscribe,
  OPEN,
  type Shop,
  setSubscribe,
  stateLine,
  ticketOpen,
} from '../api';
import { PostCard, useSeen } from './Posts';

export const BASE = '/s/shops';

/**
 * 周边好店首页：进行中的订单在最上面，今天还在排的号、最近一个预约（D-229），领了能用的券（D-219）；推给我的商户消息；店铺动态（商户发布的内容，D-216）；
 * 社区周边能下单的店（能下单的排前面）；最下面是「接收周边商户消息」开关（默认关，B4-54）。
 */
export default function Home() {
  const [shops, reloadShops, error] = useLoad(getShops);
  const [orders, reloadOrders] = useLoad(getOrders);
  const [posts, , postsError] = useLoad(() => getPosts());
  const [inbox] = useLoad(getInbox);
  const [coupons, reloadCoupons] = useLoad(getMyCoupons);
  const [visits, reloadVisits] = useLoad(getMyVisits);
  useShopLive(() => {
    reloadShops();
    reloadOrders();
    reloadCoupons();
    reloadVisits();
  });
  const tickets = visits?.tickets.filter(ticketOpen) ?? [];
  const next = visits?.upcoming.find((b) => b.status === 'booked');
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
        {tickets.map((t) => (
          <Link key={`t${t.id}`} className="sh-live" to={`${BASE}/bookings`}>
            <span className="sh-live-no">{t.no}</span>
            <span className="sh-live-tx">
              <b>
                {t.store.name} · {t.status === 'called' ? '叫到你了' : '排号中'}
              </b>
              <small>{t.status === 'called' ? '请到店里' : `前面还有 ${t.ahead} 位`}</small>
            </span>
            <ChevronRight size={18} />
          </Link>
        ))}
        {next && (
          <Link className="sh-live" to={`${BASE}/bookings`}>
            <span className="sh-live-no">
              <Emoji e="📅" size={24} />
            </span>
            <span className="sh-live-tx">
              <b>
                预约 · {dayWord(next.day)} {next.slot}
              </b>
              <small>{next.store.name}，到店报手机尾号</small>
            </span>
            <ChevronRight size={18} />
          </Link>
        )}
        {usable > 0 && (
          <Link className="sh-live sh-live-cp" to={`${BASE}/coupons`}>
            <span className="sh-live-no">
              <Emoji e="🎟️" size={26} />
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
        {!posts && !postsError && (
          <>
            <h2 className="r-sec-title">店铺动态</h2>
            <FeedSkeleton />
          </>
        )}
        {postsError && <p className="sh-foot">店铺动态没读出来：{postsError}</p>}
        <h2 className="r-sec-title">社区周边的店</h2>
        {error && <ErrorState message={error} onRetry={reloadShops} />}
        {!shops && !error && <ShopsSkeleton />}
        {shops?.length === 0 && <div className="r-state">周边还没有商户入驻</div>}
        <div className="sh-list">
          {shops?.map((s) => (
            <ShopCard key={s.id} shop={s} />
          ))}
        </div>
        <Subscribe />
        <p className="sh-foot">收银方式按门店设置：线上付下单即付，线下付到店自提或送货上门时付。</p>
      </div>
    </div>
  );
}

/** 店铺动态还没回来：三张动态卡（两行正文 + 店名、几天前、AI 生成） */
function FeedSkeleton() {
  return (
    <Skeleton className="sh-posts">
      {[0, 1, 2].map((i) => (
        <div key={i} className="sh-post">
          <span className="sh-post-tx">
            <Sk w="78%" h={15} r={5} style={{ margin: '3px 0' }} />
            <Sk w={i === 1 ? '60%' : '88%'} h={15} r={5} style={{ margin: '3px 0' }} />
            <span className="sh-sk-meta">
              <Sk w={72} h={13} r={5} />
              <Sk w={40} h={13} r={5} />
              <Sk w={58} h={16} r={6} />
            </span>
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

/** 周边的店还没回来：四张店卡（店图标、店名、营业状态+品类、营业时间+地址） */
function ShopsSkeleton() {
  return (
    <Skeleton className="sh-list">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sh-shop">
          <Sk w={52} h={52} r={17} />
          <span className="sh-shop-tx">
            <Sk w={['58%', '42%', '50%', '36%'][i]} h={17} r={6} style={{ margin: '3px 0' }} />
            <Sk w="46%" h={13} r={5} style={{ margin: '2px 0' }} />
            <Sk w="84%" h={13} r={5} style={{ margin: '2px 0' }} />
          </span>
          <ChevronRight size={18} className="sh-chev" />
        </div>
      ))}
    </Skeleton>
  );
}

function ShopCard({ shop }: { shop: Shop }) {
  const state = shop.paused ? '暂停营业' : shop.open_now ? '营业中' : '休息中';
  return (
    <Link className={`sh-shop${shop.open_now ? '' : ' off'}`} to={`${BASE}/store/${shop.id}`}>
      <Emoji e="🏪" size={28} tile={52} className="sh-shop-ic" />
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
      <Emoji e="🔔" size={28} tile={52} className="sh-shop-ic" />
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
