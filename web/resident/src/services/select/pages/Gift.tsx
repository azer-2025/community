import { type CSSProperties, useState } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, Empty, ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, listProducts, type Product } from '../api';
import { FEST_LOOK } from '../look';
import { Art, cutoffText, dateText, Hero, yuan } from '../parts';

/** 节日礼盒：按节日分（现在主要是元旦、春节），礼盒里有什么、价钱、预订截止和哪天到，自提或送货上门。 */
export default function Gift() {
  const [list, reload, error] = useLoad(() => listProducts('gift'));
  const [fest, setFest] = useState('');
  const fests = [...new Map(list?.items.map((p) => [p.festival, p.festival_text])).entries()];
  const shown = fest ? list?.items.filter((p) => p.festival === fest) : list?.items;

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="节日礼盒" />
      <div className="r-scroll sl-scroll">
        <Hero
          tone="red"
          title={
            <>
              过节送礼
              <br />
              提前订好
            </>
          }
          sub="跨年、过年走亲戚的礼盒，到日子自提或送到家门口"
          art={['🎁', '🧧', '🏮', '🍊']}
        />

        {fests.length > 1 && (
          <nav className="sl-cats">
            <button type="button" className={fest ? '' : 'on'} onClick={() => setFest('')}>
              <Emoji e="🎁" size={22} tile={44} color="#e5484d" />
              <span>全部</span>
            </button>
            {fests.map(([k, name]) => (
              <button
                key={k}
                type="button"
                className={fest === k ? 'on' : ''}
                style={{ '--c': FEST_LOOK[k]?.color } as CSSProperties}
                onClick={() => setFest(k)}
              >
                <Emoji e={FEST_LOOK[k]?.emoji ?? '🎁'} size={22} tile={44} color={FEST_LOOK[k]?.color} />
                <span>{name}</span>
              </button>
            ))}
          </nav>
        )}

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !shown ? (
          <Skeleton className="sl-list">
            {[0, 1, 2].map((i) => (
              <div key={i} className="sl-card sl-gift">
                <div className="sl-gift-top">
                  <Sk w={88} h={88} r={28} />
                  <span className="sl-gift-tx">
                    <SkText widths={['70%', '40%', '90%']} size={14} gap={9} />
                  </span>
                </div>
                <Sk w="60%" h={13} style={{ marginTop: 12 }} />
              </div>
            ))}
          </Skeleton>
        ) : shown.length === 0 ? (
          <Empty>这阵子还没有礼盒上架</Empty>
        ) : (
          <div className="sl-list">
            {shown.map((p, i) => (
              <GiftCard key={p.id} p={p} i={i} />
            ))}
          </div>
        )}
        <p className="sl-foot">到自提点取货或送到时付款，社区代收；预订截止前可以取消</p>
      </div>
    </div>
  );
}

function GiftCard({ p, i }: { p: Product; i: number }) {
  const look = FEST_LOOK[p.festival];
  return (
    <Link
      to={`${BASE}/product/${p.id}`}
      className="sl-card sl-gift"
      style={{ '--i': Math.min(i, 8), '--c': look?.color } as CSSProperties}
    >
      <div className="sl-gift-top">
        <Art e={p.emoji} color={p.color} size={88} />
        <span className="sl-gift-tx">
          <span className="sl-tag red">
            {look?.emoji} {p.festival_text}
          </span>
          <b>{p.name}</b>
          <small>{p.spec}</small>
          <div className="sl-price">
            <b>{yuan(p.price)}</b>
            <s>{yuan(p.orig_price)}</s>
          </div>
        </span>
      </div>
      <div className="sl-gift-foot">
        <span>
          <Emoji e="⏰" size={13} /> {cutoffText(p.cutoff_at)}前预订
        </span>
        <span>
          <Emoji e="🚚" size={13} /> {dateText(p.pickup_on)}到 · {p.ways.map((w) => w.text).join(' / ')}
        </span>
        <span>
          已订 {p.booked} 盒 · 剩 {p.left}
        </span>
      </div>
    </Link>
  );
}
