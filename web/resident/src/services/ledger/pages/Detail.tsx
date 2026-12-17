import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteEntry, getEntry, netAmount, yuan } from '../api';
import { NavBar as ReceiptNavBar } from './ReceiptNavBar';

/** 这一笔还没回来：居中的收支胶囊和大金额、五行明细（日期、事项、备注、怎么记的、谁记的）、底部删除/修改 */
function EntrySkeleton() {
  return (
    <>
      <Skeleton className="r-scroll lg-scroll">
        <div className="lg-detail-amt">
          <Sk w={110} h={22} r={11} style={{ margin: '0 auto' }} />
          <Sk w={180} h={36} r={9} style={{ margin: '14px auto 4px' }} />
        </div>
        <div className="r-card">
          <dl className="lg-kv">
            {[
              ['日期', 110],
              ['事项', 80],
              ['备注', 40],
              ['怎么记的', 70],
              ['谁记的', 56],
            ].map(([k, w]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>
                  <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
                </dd>
              </Fragment>
            ))}
          </dl>
        </div>
      </Skeleton>
      <div className="lg-actions">
        <Button kind="ghost" disabled>
          删除
        </Button>
        <Button disabled>修改</Button>
      </div>
    </>
  );
}

/** 一笔账的详情：谁记的、从哪来的；改、删（同户成员都能改）。 */
export default function Detail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [e, reload, error] = useLoad(() => getEntry(id), [id]);
  const [busy, setBusy] = useState(false);
  const amount = e ? netAmount(e) : 0;
  const payment = e?.payment;
  const fromReceipt = e?.source === 'receipt' && !payment;
  const bill = payment && 'bill_payment_id' in payment ? payment : null;
  const purchase = payment && 'order_path' in payment ? payment : null;
  const remove = () => {
    if (!window.confirm('删掉这一笔？同户的家人也会看不到。')) return;
    setBusy(true);
    deleteEntry(id).then(
      () => {
        toast('删掉了');
        navigate(BASE, { replace: true });
      },
      (err: Error) => {
        setBusy(false);
        toast(err.message, 'err');
      },
    );
  };
  return (
    <div className={fromReceipt ? 'r-page lg-page lg-receipt-detail' : 'r-page lg-page'}>
      {fromReceipt ? <ReceiptNavBar title="这一笔" /> : <NavBar title="这一笔" />}
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !e ? (
        <EntrySkeleton />
      ) : (
        <>
          <div className="r-scroll lg-scroll">
            <div className="lg-detail-amt">
              <Pill tone={e.kind === 'income' ? 'green' : 'gray'}>
                {e.kind === 'income' ? '收入' : '支出'}
                {fromReceipt && e.category_name ? ' · ' + e.category_name : ''}
              </Pill>
              <b>
                {amount > 0 && (e.kind === 'income' ? '+' : '-')}¥{yuan(amount)}
              </b>
            </div>
            <div className="r-card">
              <dl className="lg-kv">
                <dt>日期</dt>
                <dd>{dayText(e.spent_on)}</dd>
                <dt>{fromReceipt ? '商家' : '事项'}</dt>
                <dd>{e.merchant || '没填'}</dd>
                <dt>备注</dt>
                <dd>{e.note || '没填'}</dd>
                <dt>怎么记的</dt>
                <dd>{e.source_name}</dd>
                <dt>{e.payment ? '付款人' : '谁记的'}</dt>
                <dd>{e.by || '家人'}</dd>
                {purchase && (
                  <>
                    <dt>消费来源</dt>
                    <dd>{purchase.biz_name}</dd>
                    <dt>支付单号</dt>
                    <dd>{purchase.pay_no}</dd>
                  </>
                )}
                {payment && (
                  <>
                    <dt>原付款</dt>
                    <dd>¥{yuan(payment.paid_fen)}</dd>
                    <dt>已退款</dt>
                    <dd>¥{yuan(payment.refunded_fen)}</dd>
                    <dt>净支出</dt>
                    <dd>¥{yuan(payment.net_fen)}</dd>
                  </>
                )}
              </dl>
            </div>
          </div>
          {bill && (
            <div className="lg-actions">
              <Link className="r-btn primary block" to={`/s/bills/receipts/${bill.bill_payment_id}`}>
                查看原缴费记录
              </Link>
            </div>
          )}
          {purchase?.order_path && (
            <div className="lg-actions">
              <Link className="r-btn primary block" to={purchase.order_path}>
                查看原订单
              </Link>
            </div>
          )}
          {!payment && (
            <div className="lg-actions">
              <Button kind="ghost" loading={busy} onClick={remove}>
                删除
              </Button>
              <Button disabled={busy} onClick={() => navigate(`${BASE}/entry/${id}/edit`)}>
                修改
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
