import { Check, CircleAlert, Printer, Store, Truck, Wallet } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { refreshPayment, takeWechatReturn, yuan } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { getPrint, type PrintOrder, type PrintStatus } from '../api';

const POLL_MS = 15_000;

/** 冲印单走到哪一步：付好 → 接单 → 印好送驿站 → 到驿站 → 取走（状态名以接口返回为准，这里只排顺序和图标） */
const STEPS: { status: PrintStatus; label: string; icon: typeof Check; at: keyof PrintOrder }[] = [
  { status: 'paid', label: '已付款，等冲印商接单', icon: Wallet, at: 'paid_at' },
  { status: 'accepted', label: '冲印商接单了，正在印', icon: Printer, at: 'accepted_at' },
  { status: 'printed', label: '印好了，送驿站', icon: Truck, at: 'printed_at' },
  { status: 'arrived', label: '到驿站了，凭码取件', icon: Store, at: 'arrived_at' },
  { status: 'picked', label: '已取走', icon: Check, at: 'picked_at' },
];

const when = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 一张冲印单（B3-35）：待支付可以接着付；付好后按步骤显示进度，到驿站后大字显示取件码。没取走前每 15 秒刷新一次。 */
export default function PrintDetail() {
  const id = Number(useParams().id);
  const [order, reload, error] = useLoad(() => getPrint(id), [id]);
  const [paying, setPaying] = useState(false);
  const [returned, setReturned] = useState<ReturnType<typeof takeWechatReturn>>();
  const [checking, setChecking] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');
  const payNo =
    order?.id === id && order.pay?.channel === 'wechat' && order.pay.status === 'unpaid' ? order.pay.no : undefined;
  const oauth = returned?.oauth?.no === payNo ? returned?.oauth : undefined;

  useEffect(() => {
    const result = takeWechatReturn();
    if (result) setReturned(result);
  }, []);

  const checkPayment = useCallback(async () => {
    if (!payNo) return;
    setChecking(true);
    try {
      const checked = await refreshPayment(payNo);
      setPaymentMessage(checked.status === 'unpaid' ? '暂未确认到账' : '');
      reload();
    } catch (e) {
      setPaymentMessage((e as Error).message);
    } finally {
      setChecking(false);
    }
  }, [payNo, reload]);

  useEffect(() => {
    if (!returned?.h5 || !payNo) return;
    setReturned(undefined);
    void checkPayment();
  }, [checkPayment, payNo, returned]);

  useEffect(() => {
    if (!order || ['picked', 'closed'].includes(order.status)) return;
    const t = window.setInterval(reload, POLL_MS);
    return () => clearInterval(t);
  }, [order, reload]);

  return (
    <div className="r-page">
      <NavBar title="冲印单" />
      <div className="r-scroll">
        {error && !order ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !order ? (
          <PrintDetailSkeleton />
        ) : (
          <>
            {order.status === 'arrived' && (
              <div className="r-card dr-code">
                <small>取件码</small>
                <b>{order.pickup_code}</b>
                <span>到小区驿站报这个码取件</span>
              </div>
            )}
            {order.status === 'unpaid' && order.pay && (
              <div className="r-card dr-unpaid">
                <p>还没付款，30 分钟内没付会自动取消。</p>
                <Button block onClick={() => setPaying(true)}>
                  去支付 ¥{yuan(order.amount_fen)}
                </Button>
                {payNo && (
                  <Button block kind="ghost" loading={checking} onClick={checkPayment}>
                    查询支付结果
                  </Button>
                )}
                {paymentMessage && <p role="status">{paymentMessage}</p>}
              </div>
            )}
            {order.status === 'closed' && (
              <div className="r-card dr-unpaid">
                <p className="dr-closed">
                  <CircleAlert size={18} />
                  {order.pay?.status === 'review' ? '这笔付款正在核对，请勿重复下单' : '没有付款，这张单已取消'}
                </p>
                {order.pay?.status !== 'review' && (
                  <Link className="r-btn ghost block" to={`/s/drawing/print/${order.work_id}`}>
                    <Printer size={18} />
                    重新下单
                  </Link>
                )}
              </div>
            )}
            {!['unpaid', 'closed'].includes(order.status) && <Steps order={order} />}
            <div className="r-card dr-print-sum">
              <Link to={`/s/drawing/works/${order.work_id}`}>
                {order.thumb ? <img src={order.thumb} alt="作品" /> : <span className="dr-print-ph" />}
              </Link>
              <dl>
                <dt>尺寸</dt>
                <dd>
                  {order.size_name} × {order.qty}
                </dd>
                <dt>金额</dt>
                <dd>¥{yuan(order.amount_fen)}</dd>
                <dt>取件</dt>
                <dd>小区驿站</dd>
                <dt>下单</dt>
                <dd>{when(order.created_at)}</dd>
              </dl>
            </div>
            {error && <p className="dr-tip center dr-red">{error}，正在重试</p>}
            <p className="dr-tip center">冲印是实物，下单后不退款；印坏了免费重印，找驿站说一声就行。</p>
          </>
        )}
      </div>
      {(paying || oauth) && order?.pay?.status === 'unpaid' && (
        <PaySheet
          key={order.pay.no}
          payment={order.pay}
          oauth={oauth ? { code: oauth.code, state: oauth.state } : undefined}
          onPaid={() => {
            setPaying(false);
            setReturned(undefined);
            reload();
          }}
          onClose={() => {
            setPaying(false);
            setReturned(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Steps({ order }: { order: PrintOrder }) {
  const now = STEPS.findIndex((s) => s.status === order.status);
  return (
    <ol className="r-card dr-steps">
      {STEPS.map((s, i) => {
        const Icon = s.icon;
        const state = i < now ? 'past' : i === now ? 'now' : 'next';
        return (
          <li key={s.status} className={state} style={{ '--i': i } as CSSProperties}>
            <span className="dr-step-dot">
              <Icon size={16} strokeWidth={2.2} />
            </span>
            <span className="dr-step-txt">
              <b>{s.label}</b>
              {state !== 'next' && <small>{when(order[s.at] as string | null)}</small>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 冲印单还没回来：五步进度（圆点、步骤名、时间）、作品小图和尺寸金额几行（左边的小标题照常），底下说明照常 */
function PrintDetailSkeleton() {
  return (
    <Skeleton>
      <ol className="r-card dr-steps">
        {STEPS.map((s, i) => (
          <li key={s.status}>
            <Sk w={32} h={32} r="50%" />
            <span className="dr-step-txt dr-sk-sum dr-sk-step">
              <Sk w={[170, 170, 120, 150, 70][i]} h={18} />
              {i < 2 && <Sk w={90} h={13} />}
            </span>
          </li>
        ))}
      </ol>
      <div className="r-card dr-print-sum">
        <Sk w={84} h={84} r={12} />
        <dl>
          <dt>尺寸</dt>
          <dd>
            <Sk w={110} h={15} style={{ marginTop: 3 }} />
          </dd>
          <dt>金额</dt>
          <dd>
            <Sk w={50} h={15} style={{ marginTop: 3 }} />
          </dd>
          <dt>取件</dt>
          <dd>小区驿站</dd>
          <dt>下单</dt>
          <dd>
            <Sk w={100} h={15} style={{ marginTop: 3 }} />
          </dd>
        </dl>
      </div>
      <p className="dr-tip center">冲印是实物，下单后不退款；印坏了免费重印，找驿站说一声就行。</p>
    </Skeleton>
  );
}
