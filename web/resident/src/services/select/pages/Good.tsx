import { ChevronLeft, ChevronRight, Star, Store as StoreIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { useShopLive } from '../../../lib/shop-live';
import { BillsHeader } from '../../bills/BillsUi';
import { getShopGood, type Review } from '../../shops/api';
import { goodEmoji, yuan } from '../parts';

/** 商品详情：门店、轮播图、实时订单、邻居点评、详情描述和立即购买。 */
export default function GoodPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [p, reload, error] = useLoad(() => getShopGood(id), [id]);
  useShopLive(reload);

  return (
    <div className="r-page sl-page bl-page sf-good-page">
      <BillsHeader title="商品详情" />
      <div className="r-scroll sl-scroll with-bar">
        {error && !p ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !p ? (
          <DetailSkeleton />
        ) : (
          <>
            <Carousel photos={p.photos} name={p.name} category={p.category} />

            <section className="sf-detail-card sf-main-card">
              <div className="sf-store-row">
                <Link to={`/s/shops/store/${p.store.id}`} className="sf-store-link">
                  <StoreIcon size={16} strokeWidth={1.9} />
                  {p.store.name}
                  <ChevronRight size={14} strokeWidth={2.2} />
                </Link>
                <span>{p.order_count > 0 ? `${p.order_count} 人已下单` : '新上架'}</span>
              </div>
              <h1 className="sf-title">{p.name}</h1>
              <div className="sf-tags">
                <span>{p.category || '社区好物'}</span>
                <span className={p.store.open_now ? 'on' : 'off'}>{p.store.open_now ? '营业中' : '休息中'}</span>
              </div>
              <Link to={`/s/shops/store/${p.store.id}`} className="sf-supplier">
                <span className="sf-supplier-ic">
                  <StoreIcon size={20} strokeWidth={1.8} />
                </span>
                <span className="sf-supplier-tx">
                  <b>官方商品提供方</b>
                  <small>{p.store.name} · 社区门店直供</small>
                  <small className="sf-supplier-address">{p.store.address}</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            </section>

            <section className="sf-detail-card">
              <div className="sf-sec-head">
                <h2>
                  <i className="sf-live-dot" aria-hidden="true" />
                  实时订单
                </h2>
                <small>{p.order_count > 0 ? `${p.order_count} 人已下单` : '还没人下单'}</small>
              </div>
              {p.recent_orders.length === 0 ? (
                <p className="sf-empty">还没有人下单，来做第一个吧</p>
              ) : (
                <div className="sf-order-list">
                  {p.recent_orders.map((o) => (
                    <div key={o.id} className="sf-order-row">
                      <span className="sf-avatar" aria-hidden="true">
                        {o.who.slice(0, 1)}
                      </span>
                      <span className="sf-order-who">
                        <b>{o.who}</b>
                        <small>
                          {o.place} · {ago(o.created_at)}
                        </small>
                      </span>
                      <span className="sf-order-qty">+{o.qty}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="sf-detail-card">
              <div className="sf-sec-head">
                <h2>邻居点评</h2>
                {p.rating.count > 0 && (
                  <span className="sf-rating">
                    <Stars n={Math.round(p.rating.avg ?? 0)} />
                    <small>
                      {p.rating.avg?.toFixed(1)} · {p.rating.count} 条
                    </small>
                  </span>
                )}
              </div>
              {p.reviews.length === 0 ? (
                <p className="sf-empty">暂无邻居分享他们的看法</p>
              ) : (
                <div className="sf-reviews">
                  {p.reviews.map((r) => (
                    <ReviewCard key={`${r.source}-${r.id}`} review={r} />
                  ))}
                </div>
              )}
            </section>

            <section className="sf-detail-card">
              <div className="sf-sec-head">
                <h2>详情描述</h2>
              </div>
              <div className="sf-description">
                <p>{p.description || `由${p.store.name}提供，支持到店自提或送货上门，具体以门店实物为准。`}</p>
              </div>
              {p.photos.length > 1 && (
                <img className="sf-detail-image" src={p.photos[p.photos.length - 1].photo} alt="" loading="lazy" />
              )}
            </section>

            <p className="sf-detail-note">商品和门店信息由商户提供 · 实时订单名字已脱敏</p>
          </>
        )}
      </div>
      {p && (
        <div className="sl-actbar sf-buybar">
          <span className="sl-a-bar-price">{yuan(p.price_fen / 100)}</span>
          {p.store.open_now ? (
            <button
              type="button"
              className="sf-buy"
              onClick={() => navigate(`/s/shops/store/${p.store.id}?product=${p.id}&buy=1`)}
            >
              立即购买
            </button>
          ) : (
            <button type="button" className="sf-buy is-off" disabled>
              门店休息中
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Carousel({
  photos,
  name,
  category,
}: {
  photos: { photo: string; thumb: string | null }[];
  name: string;
  category: string;
}) {
  const [index, setIndex] = useState(0);
  const count = photos.length;
  const current = count ? Math.min(index, count - 1) : 0;
  const touch = useRef<number | null>(null);

  useEffect(() => {
    if (count <= 1) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % count), 4500);
    return () => window.clearInterval(timer);
  }, [count]);

  useEffect(() => {
    setIndex((i) => (count ? Math.min(i, count - 1) : 0));
  }, [count]);

  if (count === 0) {
    return (
      <div className="sf-banner sf-banner-empty">
        <div className="sf-banner-fallback">
          <span className="sf-banner-emoji" aria-hidden="true">
            {goodEmoji(category, name)}
          </span>
          <span>{name}</span>
        </div>
      </div>
    );
  }

  const move = (dir: -1 | 1) => setIndex((i) => (i + dir + count) % count);

  return (
    <div
      className="sf-banner"
      onTouchStart={(e) => {
        touch.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = (e.changedTouches[0]?.clientX ?? touch.current) - touch.current;
        touch.current = null;
        if (Math.abs(dx) > 40) move(dx < 0 ? 1 : -1);
      }}
    >
      <img src={photos[current].photo} alt={`${name} 图片 ${current + 1}`} />
      {count > 1 && (
        <>
          <button type="button" className="sf-banner-arrow left" aria-label="上一张" onClick={() => move(-1)}>
            <ChevronLeft size={22} />
          </button>
          <button type="button" className="sf-banner-arrow right" aria-label="下一张" onClick={() => move(1)}>
            <ChevronRight size={22} />
          </button>
        </>
      )}
      {count > 1 && (
        <span className="sf-dots" aria-hidden="true">
          {photos.map((photo, i) => (
            <i key={photo.photo} className={i === current ? 'on' : ''} />
          ))}
        </span>
      )}
      <span className="sf-banner-count">
        {current + 1}/{count}
      </span>
    </div>
  );
}

function ReviewCard({ review }: { review: Review }) {
  return (
    <div className="sf-review">
      <div className="sf-review-head">
        <Stars n={review.stars} size={13} />
        <small>{dateText(review.created_at)}</small>
      </div>
      {review.text ? <p>{review.text}</p> : <p className="sf-review-no-text">只打了分，没写评语</p>}
      {review.items.length > 0 && <small className="sf-review-items">买了 {review.items.join('、')}</small>}
      {review.reply && (
        <p className="sf-review-reply">
          <b>商家回复：</b>
          {review.reply}
        </p>
      )}
    </div>
  );
}

function Stars({ n, size = 14 }: { n: number; size?: number }) {
  return (
    <span className="sf-stars" role="img" aria-label={`${n} 星`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} fill={i <= n ? 'currentColor' : 'none'} strokeWidth={1.8} />
      ))}
    </span>
  );
}

function ago(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  return `${Math.floor(hours / 24)}天前`;
}

function dateText(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function DetailSkeleton() {
  return (
    <Skeleton>
      <div className="sf-banner sf-banner-empty">
        <Sk w={72} h={72} r={24} />
      </div>
      <section className="sf-detail-card">
        <Sk w="38%" h={15} r={6} />
        <Sk w="80%" h={22} r={6} style={{ marginTop: 12 }} />
        <Sk w="46%" h={18} r={6} style={{ marginTop: 12 }} />
        <Sk w="100%" h={58} r={14} style={{ marginTop: 16 }} />
      </section>
      <section className="sf-detail-card">
        <Sk w="30%" h={17} r={6} />
        <Sk w="100%" h={48} r={10} style={{ marginTop: 14 }} />
      </section>
    </Skeleton>
  );
}
