import { Plus } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, Empty, ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, getMeta, listProducts, type Product } from '../api';
import { CartBar } from '../book';
import { cart, useCart } from '../cart';
import { CAT_LOOK } from '../look';
import { Art, Bar, cutoffText, dayText, Stepper, yuan } from '../parts';

/** 每日优选：截单和取货时间写在顶上；按分类筛；每样能直接加进购物车，底栏一次结算。 */
export default function Daily() {
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [list, reload, error] = useLoad(() => listProducts('daily'));
  const [cat, setCat] = useState('');
  const shown = cat ? list?.items.filter((p) => p.category === cat) : list?.items;

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="每日优选" />
      <div className="r-scroll sl-scroll with-bar">
        <section className="sl-batch">
          {meta ? (
            <>
              <div>
                <Emoji e="⏰" size={20} tile={38} color="#ff8a3d" />
                <span>
                  <small>截单</small>
                  <b>{cutoffText(meta.batch.cutoff_at)}</b>
                </span>
              </div>
              <div>
                <Emoji e="📍" size={20} tile={38} color="#34c759" />
                <span>
                  <small>{dayText(meta.batch.pickup_on)}</small>
                  <b>
                    {meta.pickup_hours} {meta.pickup_point.replace(/（.*）/, '')}
                  </b>
                </span>
              </div>
            </>
          ) : metaError ? (
            <ErrorState message={metaError} onRetry={reloadMeta} />
          ) : (
            <Skeleton className="sl-batch-sk">
              <Sk w="45%" h={38} r={12} />
              <Sk w="45%" h={38} r={12} />
            </Skeleton>
          )}
        </section>

        <nav className="sl-cats">
          <button type="button" className={cat ? '' : 'on'} onClick={() => setCat('')}>
            <Emoji e="🧺" size={22} tile={44} color="#ff8a3d" />
            <span>全部</span>
          </button>
          {Object.entries(meta?.categories ?? {}).map(([k, name]) => (
            <button
              key={k}
              type="button"
              className={cat === k ? 'on' : ''}
              style={{ '--c': CAT_LOOK[k]?.color } as CSSProperties}
              onClick={() => setCat(k)}
            >
              <Emoji e={CAT_LOOK[k]?.emoji ?? '🛒'} size={22} tile={44} color={CAT_LOOK[k]?.color} />
              <span>{name}</span>
            </button>
          ))}
        </nav>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !shown ? (
          <RowsSkeleton />
        ) : shown.length === 0 ? (
          <Empty>这一类今天没有上架</Empty>
        ) : (
          <div className="sl-list">
            {shown.map((p, i) => (
              <Row key={p.id} p={p} i={i} max={meta?.limits.qty ?? 10} />
            ))}
          </div>
        )}
        {list && <p className="sl-foot">{meta?.pay ?? '到自提点取货时付款，社区代收'}</p>}
      </div>
      {list && <CartBar products={list.items} meta={meta} />}
    </div>
  );
}

/** 一样商品：左边 emoji 大图；右边名字、规格、已订和剩余、价钱；右下角加购物车（加过的变成加减）。
 * 整张卡点进详情（Link），加购按钮浮在右下角，不在 Link 里面。 */
function Row({ p, i, max }: { p: Product; i: number; max: number }) {
  const items = useCart();
  const inCart = items[p.id] ?? 0;
  const limit = Math.min(p.left, max);
  return (
    <div className="sl-card sl-row" style={{ '--i': Math.min(i, 8) } as CSSProperties}>
      <Link to={`${BASE}/product/${p.id}`} className="sl-row-link">
        <Art e={p.emoji} color={p.color} size={84} />
        <div className="sl-row-tx">
          <h3>{p.name}</h3>
          <p>{p.spec}</p>
          <div className="sl-row-sold">
            <Bar p={(p.booked / p.stock) * 100} color={p.color} />
            <small>
              已订 {p.booked} 份{p.left <= 10 ? ` · 剩 ${p.left}` : ''}
            </small>
          </div>
          <div className="sl-price">
            <b>{yuan(p.price)}</b>
            <s>{yuan(p.orig_price)}</s>
          </div>
        </div>
      </Link>
      <div className="sl-row-act">
        {p.left === 0 ? (
          <span className="sl-out">订完了</span>
        ) : inCart > 0 ? (
          <Stepper small min={0} value={inCart} max={limit} onChange={(n) => cart.set(p.id, n)} />
        ) : (
          <button type="button" className="sl-add" aria-label={`把${p.name}加进购物车`} onClick={() => cart.add(p.id)}>
            <Plus size={18} strokeWidth={2.6} />
          </button>
        )}
      </div>
    </div>
  );
}

function RowsSkeleton() {
  return (
    <Skeleton className="sl-list">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sl-card sl-row">
          <div className="sl-row-link">
            <Sk w={84} h={84} r={27} />
            <div className="sl-row-tx">
              <SkText widths={[i % 2 ? '50%' : '64%', '72%']} size={14} gap={8} />
              <Sk w="70%" h={6} style={{ marginTop: 10 }} />
              <Sk w={80} h={22} r={6} style={{ marginTop: 10 }} />
            </div>
          </div>
          <div className="sl-row-act">
            <Sk w={32} h={32} r={16} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}
