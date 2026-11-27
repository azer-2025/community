import { Phone, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import {
  cancelOrder,
  getOrder,
  getOrderPayment,
  OPEN,
  type Order,
  REVIEW_TEXT_MAX,
  reviewOrder,
  stateLine,
  yuan,
} from '../api';
import { toneOf, when } from './Orders';

const STEPS = ['下单', '接单', '备好', '完成'];
const stepOf: Record<Order['status'], number> = { new: 0, making: 1, ready: 2, done: 3, cancelled: 3 };
/** 进行中的单开着页面时多久问一次商家那边到哪一步了 */
const POLL_MS = 10_000;

/** 订单还没回来：取货号卡（大号码、状态、一句话、四步进度）+ 店和明细卡（店名地址、几行商品、合计、取货方式与时间） */
function OrderSkeleton() {
  return (
    <Skeleton>
      <div className="sh-no">
        <small>取货号</small>
        <Sk w={84} h={40} r={10} style={{ display: 'block', margin: '6px auto 10px' }} />
        <Sk w={56} h={22} r={11} style={{ display: 'block', margin: '0 auto' }} />
        <Sk w={120} h={15} r={5} style={{ display: 'block', margin: '12px auto 2px' }} />
        <div className="sh-steps">
          {STEPS.map((s) => (
            <span key={s}>
              <i />
              {s}
            </span>
          ))}
        </div>
      </div>
      <div className="r-card">
        <div className="sh-store-row">
          <span>
            <Sk w="42%" h={17} r={6} style={{ margin: '3px 0' }} />
            <Sk w="52%" h={13} r={5} style={{ margin: '2px 0' }} />
          </span>
          <Sk w={24} h={24} r={8} />
        </div>
        <ul className="sh-lines">
          {['28%', '24%'].map((w) => (
            <li key={w}>
              <Sk w={w} h={15} r={5} style={{ margin: '3px 0' }} />
              <Sk w={36} h={15} r={5} style={{ margin: '3px 0' }} />
            </li>
          ))}
          <li className="sum">
            <Sk w="36%" h={15} r={5} style={{ margin: '3px 0' }} />
            <Sk w={48} h={15} r={5} style={{ margin: '3px 0' }} />
          </li>
        </ul>
        <dl className="sh-kv">
          <dt>取货方式</dt>
          <dd>
            <Sk w={64} h={15} r={5} />
          </dd>
          <dt>下单时间</dt>
          <dd>
            <Sk w={110} h={15} r={5} />
          </dd>
        </dl>
      </div>
    </Skeleton>
  );
}

/** 一单的详情：取货号、到哪一步了、买了什么；商家还没接单时可以取消 */
export default function OrderPage() {
  const id = Number(useParams().id);
  const placed = !!(useLocation().state as { placed?: boolean } | null)?.placed;
  const [loaded, reload, error] = useLoad(() => getOrder(id), [id]);
  const [order, setOrder] = useState<Order>();
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<Payment | null>(null);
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

  /** 「去付款」：拿收银台（模拟支付是确认地址），弹 PaySheet */
  const startPay = () => {
    setBusy(true);
    getOrderPayment(id).then(
      (p) => {
        setBusy(false);
        if (!p.prepay) {
          // 没开线上付、或者已经付了/超时关了：重新读一遍单子，状态就对了
          reload();
          toast('这单现在不用付了，看看最新状态', 'err');
          return;
        }
        setPaying({
          no: p.pay_no ?? '',
          subject: `周边好店 · ${order?.store.name ?? ''}`,
          amount_fen: p.amount_fen ?? order?.pay_fen ?? 0,
          channel: p.prepay.channel,
          channel_name: p.prepay.channel === 'mock' ? '模拟支付' : p.prepay.channel,
          status: 'unpaid',
          status_name: '待付款',
          expires_at: p.expires_at ?? '',
          paid_at: null,
          prepay: p.prepay,
        });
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
        {!order && !error && <OrderSkeleton />}
        {order && (
          <>
            {placed && order.status === 'new' && <p className="sh-ok">下单成功，商家接单后这里会更新</p>}
            {order.need_pay && (
              <div className="sh-acts">
                <p className="sh-pay-tip">还没付款，付了商家才能接单；超时没付会自动取消。</p>
                <Button block loading={busy} onClick={startPay}>
                  去付款 {yuan(order.pay_fen)}
                </Button>
              </div>
            )}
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
                {order.coupon && (
                  <li className="sh-off">
                    <span>优惠券 · {order.coupon}</span>
                    <span>−{yuan(order.discount_fen)}</span>
                  </li>
                )}
                <li className="sum">
                  <span>
                    {order.coupon ? '实付' : '合计'}（
                    {order.pay_status === 'paid'
                      ? '已线上付'
                      : order.pay_status === 'refunded'
                        ? '已原路退回'
                        : order.pay_status === 'unpaid'
                          ? '待付款'
                          : order.mode === 'pickup'
                            ? '取货时付'
                            : '送到时付'}
                    ）
                  </span>
                  <span>{yuan(order.pay_fen)}</span>
                </li>
              </ul>
              {order.pay_status === 'refunded' && <p className="sh-pay-tip">已原路退回 {yuan(order.refunded_fen)}</p>}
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
            {order.review && <MyReview order={order} />}
            {order.can_review && <RateForm id={order.id} onDone={setOrder} />}
            {!order.can_cancel && OPEN.includes(order.status) && (
              <p className="sh-foot">商家已经接单了，要取消请打电话给商家。</p>
            )}
          </>
        )}
      </div>
      {paying && (
        <PaySheet
          payment={paying}
          onClose={() => setPaying(null)}
          onPaid={() => {
            setPaying(null);
            toast('付好了，商家马上接单');
            reload();
          }}
        />
      )}
    </div>
  );
}

export function Stars({ n, size = 16, onPick }: { n: number; size?: number; onPick?: (n: number) => void }) {
  if (onPick)
    return (
      <fieldset className="sh-stars">
        <legend className="sh-sr">打几星</legend>
        {[1, 2, 3, 4, 5].map((i) => (
          <button key={i} type="button" aria-label={`${i} 星`} className={i <= n ? 'on' : ''} onClick={() => onPick(i)}>
            <Star size={size} />
          </button>
        ))}
      </fieldset>
    );
  return (
    <span className="sh-stars" role="img" aria-label={`${n} 星`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} className={i <= Math.round(n) ? 'on' : ''} />
      ))}
    </span>
  );
}

/** 已完成 7 天内可以评一次：打星、写一句 */
function RateForm({ id, onDone }: { id: number; onDone: (o: Order) => void }) {
  const [stars, setStars] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = () => {
    setBusy(true);
    reviewOrder(id, stars, text).then(
      (o) => {
        setBusy(false);
        onDone(o);
        toast('谢谢评价');
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-card sh-rate">
      <b>这一单怎么样？</b>
      <Stars n={stars} size={30} onPick={setStars} />
      <textarea
        className="sh-note sh-rate-tx"
        rows={3}
        value={text}
        maxLength={REVIEW_TEXT_MAX}
        placeholder="说说东西和服务（可以不写）"
        onChange={(e) => setText(e.target.value)}
      />
      <Button block disabled={!stars} loading={busy} onClick={submit}>
        提交评价
      </Button>
    </div>
  );
}

function MyReview({ order }: { order: Order }) {
  const r = order.review;
  if (!r) return null;
  return (
    <div className="r-card sh-rate">
      <b>我的评价</b>
      <Stars n={r.stars} />
      {r.text && <p>{r.text}</p>}
      {r.reply && (
        <p className="sh-reply">
          <b>商家回复：</b>
          {r.reply}
        </p>
      )}
    </div>
  );
}
