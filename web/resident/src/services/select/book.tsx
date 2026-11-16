import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, useToast } from '../../components';
import { BASE, type Meta, type Product, placeOrders, type Way } from './api';
import { cart, useCart } from './cart';
import { Art, cutoffText, dayText, Sheet, Stepper, yuan } from './parts';

/** 取货说明：哪天、几点、在哪取、怎么付 */
function PickupNote({ meta, day, way, cutoff }: { meta?: Meta; day: string; way: Way; cutoff: string }) {
  return (
    <ul className="sl-note-list">
      <li>
        <Emoji e="⏰" size={17} />
        <span>{cutoffText(cutoff)} 截单，截单前随时能取消</span>
      </li>
      <li>
        <Emoji e={way === 'delivery' ? '🚚' : '📍'} size={17} />
        <span>
          {way === 'delivery'
            ? `${dayText(day)}送到家门口（${meta?.delivery_note ?? '小区内免费'}）`
            : `${dayText(day)} ${meta?.pickup_hours ?? ''} 到${meta?.pickup_point ?? '社区服务站'}取`}
        </span>
      </li>
      <li>
        <Emoji e="💰" size={17} />
        <span>{meta?.pay ?? '到自提点取货时付款，社区代收'}，现在不用付钱</span>
      </li>
    </ul>
  );
}

/** 直接预订一样：选份数（礼盒还要选自提或送货上门），确认就下单 */
export function BookSheet({ p, meta, onClose }: { p: Product; meta?: Meta; onClose: () => void }) {
  const [qty, setQty] = useState(1);
  const [way, setWay] = useState<Way>(p.ways[0]?.key ?? 'pickup');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  const max = Math.min(p.left, meta?.limits.qty ?? 10);

  const submit = async () => {
    setBusy(true);
    try {
      await placeOrders([{ product_id: p.id, qty }], way);
      toast('预订好了，到时候来取');
      nav(`${BASE}/orders`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <Sheet title={p.kind === 'gift' ? '预订礼盒' : '直接预订'} onClose={onClose}>
      <div className="sl-sheet-item">
        <Art e={p.emoji} color={p.color} size={56} />
        <div>
          <b>{p.name}</b>
          <small>{p.spec}</small>
          <em>{yuan(p.price)}</em>
        </div>
        <Stepper value={qty} max={Math.max(1, max)} onChange={setQty} />
      </div>
      {p.ways.length > 1 && (
        <div className="sl-ways">
          {p.ways.map((w) => (
            <button
              key={w.key}
              type="button"
              aria-pressed={way === w.key}
              className={way === w.key ? 'on' : ''}
              onClick={() => setWay(w.key)}
            >
              <Emoji e={w.key === 'delivery' ? '🚚' : '🏪'} size={20} />
              {w.text}
            </button>
          ))}
        </div>
      )}
      <PickupNote meta={meta} day={p.pickup_on} way={way} cutoff={p.cutoff_at} />
      <div className="sl-sheet-foot">
        <span>
          合计 <b>{yuan(Math.round(p.price * qty * 100) / 100)}</b>
        </span>
        <Button loading={busy} disabled={max < 1} onClick={submit}>
          {max < 1 ? '订完了' : '确认预订'}
        </Button>
      </div>
    </Sheet>
  );
}

/** 购物车底栏：几样、合计、去结算；点开是购物车弹层，一次结算 */
export function CartBar({ products, meta }: { products: Product[]; meta?: Meta }) {
  const items = useCart();
  const [open, setOpen] = useState(false);
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = Object.entries(items)
    .map(([id, qty]) => ({ p: byId.get(Number(id)), qty }))
    .filter((x): x is { p: Product; qty: number } => !!x.p);
  const count = lines.reduce((n, x) => n + x.qty, 0);
  const total = Math.round(lines.reduce((n, x) => n + x.p.price * x.qty, 0) * 100) / 100;
  if (count === 0 && !open) return null;
  return (
    <>
      <div className="sl-cartbar">
        <button type="button" className="sl-cartbar-l" onClick={() => setOpen(true)} aria-label="看购物车">
          <span className="sl-cart-ic">
            <Emoji e="🧺" size={26} />
            <i>{count}</i>
          </span>
          <span>
            <b>{yuan(total)}</b>
            <small>{meta ? `${cutoffText(meta.batch.cutoff_at)}截单` : '取货时付款'}</small>
          </span>
        </button>
        <Button onClick={() => setOpen(true)}>去结算</Button>
      </div>
      {open && <CartSheet lines={lines} total={total} meta={meta} onClose={() => setOpen(false)} />}
    </>
  );
}

function CartSheet({
  lines,
  total,
  meta,
  onClose,
}: {
  lines: { p: Product; qty: number }[];
  total: number;
  meta?: Meta;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  const submit = async () => {
    setBusy(true);
    try {
      await placeOrders(lines.map((x) => ({ product_id: x.p.id, qty: x.qty })));
      cart.clear();
      toast('预订好了，明天来取');
      nav(`${BASE}/orders`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <Sheet title="购物车" onClose={onClose}>
      {lines.length === 0 ? (
        <p className="sl-empty">购物车空了</p>
      ) : (
        <>
          <ul className="sl-cart-lines">
            {lines.map(({ p, qty }) => (
              <li key={p.id}>
                <Art e={p.emoji} color={p.color} size={46} />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.spec} · {yuan(p.price)}
                  </small>
                </span>
                <Stepper
                  small
                  min={0}
                  value={qty}
                  max={Math.min(p.left, meta?.limits.qty ?? 10)}
                  onChange={(n) => cart.set(p.id, n)}
                />
              </li>
            ))}
          </ul>
          {meta && <PickupNote meta={meta} day={meta.batch.pickup_on} way="pickup" cutoff={meta.batch.cutoff_at} />}
          <div className="sl-sheet-foot">
            <span>
              合计 <b>{yuan(total)}</b>
            </span>
            <Button loading={busy} onClick={submit}>
              确认预订
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}
