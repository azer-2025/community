import { type CSSProperties, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  Empty,
  ErrorState,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { sendToLedger } from '../../../lib/link-bus';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, cancelOrder, getMine, type Order } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { ORDER_TONE } from '../look';
import { Art, cutoffText, dayText, yuan } from '../parts';

/** 我的订单：预订（截单前能取消）和我参加的接龙。不收线上付款，取货时付。 */
export default function Orders() {
  const [data, reload, error] = useLoad(getMine);
  const [tab, setTab] = useState<'orders' | 'groups'>('orders');
  const [orders, setOrders] = useState<Order[]>();
  const list = orders ?? data?.orders;
  const toCollect = list?.filter((o) => o.status === 'arrived') ?? [];

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="我的订单" />
      <div className="r-scroll sl-scroll">
        <AppleChipGroup<'orders' | 'groups'>
          ariaLabel="订单与接龙切换"
          variant="track"
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'orders',
              label: '预订',
              badge: list ? list.filter((o) => o.status !== 'cancelled').length : undefined,
            },
            {
              value: 'groups',
              label: '接龙',
              badge: data ? data.groups.length : undefined,
            },
          ]}
        />

        {toCollect.length > 0 && tab === 'orders' && (
          <section className="sl-collect">
            <Emoji e="📦" size={24} tile={44} color="#ff9500" />
            <span>
              <b>有 {toCollect.length} 单到站了，可以去取</b>
              <small>
                {toCollect[0].place} · {toCollect[0].pickup_hours}
              </small>
            </span>
          </section>
        )}

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data || !list ? (
          <Skeleton className="sl-list">
            {tab === 'orders' ? (
              [0, 1, 2].map((i) => (
                <div key={i} className="sl-card sl-oc">
                  <div className="sl-oc-top">
                    <Sk w={52} h={52} r={17} />
                    <span className="sl-oc-tx">
                      <SkText widths={['56%', '40%']} size={14} gap={8} />
                    </span>
                    <Sk w={60} h={22} r={11} />
                  </div>
                  <SkText widths={['80%', '60%']} size={12} gap={8} style={{ marginTop: 12 }} />
                </div>
              ))
            ) : (
              <GroupCardSk />
            )}
          </Skeleton>
        ) : tab === 'orders' ? (
          list.length === 0 ? (
            <Empty>
              还没订过东西，去<Link to={`${BASE}/daily`}>每日优选</Link>看看
            </Empty>
          ) : (
            <div className="sl-list">
              {list.map((o, i) => (
                <OrderCard
                  key={o.id}
                  o={o}
                  i={i}
                  onChange={(next) => setOrders(list.map((x) => (x.id === next.id ? next : x)))}
                />
              ))}
            </div>
          )
        ) : data.groups.length === 0 ? (
          <Empty>
            还没参加过接龙，去<Link to={`${BASE}/group`}>拼团接龙</Link>看看
          </Empty>
        ) : (
          <div className="sl-list">
            {data.groups.map((g, i) => (
              <GroupCard key={g.id} g={g} i={i} />
            ))}
          </div>
        )}
        {data && <p className="sl-foot">{data.pay}，现在不用付钱</p>}
      </div>
    </div>
  );
}

function OrderCard({ o, i, onChange }: { o: Order; i: number; onChange: (o: Order) => void }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const cancel = async () => {
    if (!window.confirm(`确定取消「${o.name}」这一单吗？`)) return;
    setBusy(true);
    try {
      onChange(await cancelOrder(o.id));
      toast('取消了');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const where =
    o.way === 'delivery'
      ? `${dayText(o.pickup_on)}送到 ${o.place}`
      : `${dayText(o.pickup_on)} ${o.pickup_hours} · ${o.place}`;
  return (
    <section
      className={`sl-card sl-oc${o.status === 'cancelled' ? ' off' : ''}`}
      style={{ '--i': Math.min(i, 8) } as CSSProperties}
    >
      <Link to={`${BASE}/product/${o.product_id}`} className="sl-oc-top">
        <Art e={o.emoji} color={o.color} size={52} />
        <span className="sl-oc-tx">
          <b>{o.name}</b>
          <small>
            {o.spec} × {o.qty}
          </small>
        </span>
        <span className={`sl-tag ${ORDER_TONE[o.status]}`}>{o.status_text}</span>
      </Link>
      <ul className="sl-oc-info">
        <li>
          <Emoji e={o.way === 'delivery' ? '🚚' : '📍'} size={13} />
          <span>{where}</span>
        </li>
        {o.status === 'booked' && (
          <li>
            <Emoji e="⏰" size={13} />
            <span>{o.can_cancel ? `${cutoffText(o.cutoff_at)}截单，截单前能取消` : '已截单，等到货'}</span>
          </li>
        )}
      </ul>
      <div className="sl-oc-foot">
        <span>
          {o.status === 'picked' ? '已付' : '取货时付'} <b>{yuan(o.amount)}</b>
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          {o.status !== 'cancelled' && (
            <Button
              kind="ghost"
              onClick={() =>
                sendToLedger(navigate, {
                  amount: String(o.amount),
                  category: 'grocery',
                  merchant: '社区优选',
                  note: `${o.name} × ${o.qty}`,
                  source: { kind: 'link', label: '社区优选', to: `${BASE}/orders` },
                })
              }
            >
              记一笔
            </Button>
          )}
          {o.can_cancel && (
            <Button kind="ghost" loading={busy} onClick={cancel}>
              取消预订
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
