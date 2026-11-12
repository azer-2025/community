import { Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
import { cancelOrder, getOrder, OPEN, type Order, stateLine, yuan } from '../api';
import { toneOf, when } from './Orders';

const STEPS = ['下单', '接单', '备好', '完成'];
const stepOf: Record<Order['status'], number> = { new: 0, making: 1, ready: 2, done: 3, cancelled: 3 };
/** 进行中的单开着页面时多久问一次商家那边到哪一步了 */
const POLL_MS = 10_000;

/** 一单的详情：取货号、到哪一步了、买了什么；商家还没接单时可以取消 */
export default function OrderPage() {
  const id = Number(useParams().id);
  const placed = !!(useLocation().state as { placed?: boolean } | null)?.placed;
  const [loaded, reload, error] = useLoad(() => getOrder(id), [id]);
  const [order, setOrder] = useState<Order>();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => setOrder(loaded), [loaded]);
  const live = !!order && OPEN.includes(order.status);
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && reload(), POLL_MS);
    return () => window.clearInterval(t);
  }, [live, reload]);

  const cancel = () => {
    setBusy(true);
    cancelOrder(id).then(
      (o) => {
        setBusy(false);
        setOrder(o);
        toast('已取消');
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page sh-page">
      <NavBar title="订单详情" />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!order && !error && <Loading />}
        {order && (
          <>
            {placed && order.status === 'new' && <p className="sh-ok">下单成功，商家接单后这里会更新</p>}
            <div className="sh-no">
              <small>取货号</small>
              <b>{order.no}</b>
              <Pill tone={toneOf(order)}>{order.status_name}</Pill>
              <p>{stateLine(order)}</p>
              {order.status !== 'cancelled' && (
                <div className="sh-steps">
                  {STEPS.map((s, k) => (
                    <span key={s} className={k <= stepOf[order.status] ? 'd' : ''}>
                      <i />
                      {s}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="r-card">
              <div className="sh-store-row">
                <span>
                  <b>{order.store.name}</b>
                  <small>{order.store.address}</small>
                </span>
                {order.store.phone && (
                  <a className="sh-icon" href={`tel:${order.store.phone}`} aria-label="打电话给商家">
                    <Phone size={20} strokeWidth={1.8} />
                  </a>
                )}
              </div>
              <ul className="sh-lines">
                {order.items.map((x) => (
                  <li key={x.name}>
                    <span>
                      {x.name} × {x.qty}
                    </span>
                    <span>{yuan(x.price_fen * x.qty)}</span>
                  </li>
                ))}
                <li className="sum">
                  <span>合计（{order.mode === 'pickup' ? '取货时付' : '送到时付'}）</span>
                  <span>{yuan(order.total_fen)}</span>
                </li>
              </ul>
              <dl className="sh-kv">
                <dt>取货方式</dt>
                <dd>{order.mode_name}</dd>
                <dt>下单时间</dt>
                <dd>{when(order.created_at)}</dd>
                {order.note && (
                  <>
                    <dt>备注</dt>
                    <dd>{order.note}</dd>
                  </>
                )}
              </dl>
            </div>
            {order.can_cancel && (
              <div className="sh-acts">
                <Button block kind="ghost" loading={busy} onClick={cancel}>
                  取消订单
                </Button>
              </div>
            )}
            {!order.can_cancel && OPEN.includes(order.status) && (
              <p className="sh-foot">商家已经接单了，要取消请打电话给商家。</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
