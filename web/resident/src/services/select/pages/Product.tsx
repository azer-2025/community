import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, getMeta, getProduct } from '../api';
import { BookSheet } from '../book';
import { cart, useCart } from '../cart';
import { FEST_LOOK } from '../look';
import { Art, Bar, cutoffText, dateText, dayText, yuan } from '../parts';

/** 商品详情（每日优选和节日礼盒共用）：大图、价钱、已订几份、截单和取货、介绍、礼盒里有什么、产地摘要（点进溯源）。 */
export default function ProductPage() {
  const id = Number(useParams().id);
  const [meta] = useLoad(getMeta);
  const [p, reload, error] = useLoad(() => getProduct(id), [id]);
  const [booking, setBooking] = useState(false);
  const items = useCart();
  const toast = useToast();
  const gift = p?.kind === 'gift';

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title={gift ? '节日礼盒' : '每日优选'} />
      <div className="r-scroll sl-scroll with-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !p ? (
          <DetailSkeleton />
        ) : (
          <>
            <section className="sl-pd-hero" style={{ background: `color-mix(in srgb, ${p.color} 10%, #fff)` }}>
              <Art e={p.emoji} color="#ffffff" size={132} />
              {gift && p.festival && (
                <span className="sl-tag red">
                  {FEST_LOOK[p.festival]?.emoji} {p.festival_text}礼盒
                </span>
              )}
            </section>
            <section className="sl-card sl-pd-main">
              <div className="sl-price big">
                <b>{yuan(p.price)}</b>
                <s>{yuan(p.orig_price)}</s>
                <span className="sl-save">省 {yuan(Math.round((p.orig_price - p.price) * 100) / 100)}</span>
              </div>
              <h1>{p.name}</h1>
              <p className="sl-pd-spec">{p.spec}</p>
              <div className="sl-row-sold">
                <Bar p={(p.booked / p.stock) * 100} color={p.color} />
                <small>
                  已订 {p.booked} 份 · 还剩 {p.left} 份
                </small>
              </div>
            </section>

            <section className="sl-card">
              <ul className="sl-note-list">
                <li>
                  <Emoji e="⏰" size={17} />
                  <span>{gift ? `${cutoffText(p.cutoff_at)}前可以预订` : `${cutoffText(p.cutoff_at)}截单`}</span>
                </li>
                <li>
                  <Emoji e="📍" size={17} />
                  <span>
                    {dayText(p.pickup_on)}
                    {gift ? '到货，' : ` ${p.pickup_hours} `}
                    {gift ? p.ways.map((w) => w.text).join('或') : `到${p.pickup_point}取`}
                  </span>
                </li>
                <li>
                  <Emoji e="💰" size={17} />
                  <span>{p.pay}</span>
                </li>
              </ul>
            </section>

            {p.contents.length > 0 && (
              <section className="sl-card">
                <h2 className="sl-card-h">礼盒里有什么</h2>
                <ul className="sl-contents">
                  {p.contents.map((c) => (
                    <li key={c}>
                      <Emoji e="✔️" size={14} />
                      {c}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {p.intro && (
              <section className="sl-card">
                <h2 className="sl-card-h">说明</h2>
                <p className="sl-intro">{p.intro}</p>
              </section>
            )}

            {p.origin && (
              <Link to={`${BASE}/origin/${p.id}`} className="sl-card sl-pd-origin">
                <Emoji e="🌾" size={24} tile={46} color="#2f9e6b" />
                <span>
                  <b>产地溯源 · {p.origin.place}</b>
                  <small>
                    {p.origin.farm} · {dateText(p.origin.made_on)}
                    {p.origin.made_kind}
                  </small>
                  <em>
                    <Emoji e="✅" size={13} />
                    {p.origin.verdict}
                  </em>
                </span>
                <ChevronRight size={18} />
              </Link>
            )}

            <Link to="/s/recipes/" className="sl-card sl-pd-origin">
              <Emoji e="🍳" size={24} tile={46} color="#ea580c" />
              <span>
                <b>去智能菜谱看做法</b>
                <small>看看「{p.name}」适合做什么家常菜</small>
              </span>
              <ChevronRight size={18} />
            </Link>
          </>
        )}
      </div>
      {p && (
        <div className="sl-actbar">
          {gift ? (
            <Button block disabled={p.left < 1} onClick={() => setBooking(true)}>
              {p.left < 1 ? '订完了' : '预订礼盒'}
            </Button>
          ) : (
            <>
              <span className="sl-a-bar-price">{yuan(p.price)}</span>
              <Button
                kind="ghost"
                disabled={p.left < 1}
                onClick={() => {
                  cart.add(p.id);
                  toast('加进购物车了');
                }}
              >
                加购{items[p.id] ? ` ${items[p.id]}` : ''}
              </Button>
              <Button disabled={p.left < 1} onClick={() => setBooking(true)}>
                {p.left < 1 ? '订完了' : '立即预订'}
              </Button>
            </>
          )}
        </div>
      )}
      {booking && p && <BookSheet p={p} meta={meta} onClose={() => setBooking(false)} />}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Skeleton>
      <section className="sl-pd-hero">
        <Sk w={132} h={132} r={42} />
      </section>
      <section className="sl-card sl-pd-main">
        <Sk w={120} h={30} r={8} />
        <SkText widths={['50%', '36%']} size={18} gap={10} style={{ marginTop: 12 }} />
        <Sk w="80%" h={6} style={{ marginTop: 14 }} />
      </section>
      <section className="sl-card">
        <SkText widths={['60%', '84%', '70%']} size={14} gap={14} />
      </section>
    </Skeleton>
  );
}
