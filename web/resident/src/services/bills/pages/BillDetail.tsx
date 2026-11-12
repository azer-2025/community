import { Calculator, ReceiptText } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, getBill, md, money, when } from '../api';

/** 一笔账单的明细：应收、怎么算的、前台已收、还要缴多少；线上缴的能看电子收据。 */
export default function BillDetail() {
  const { id = '' } = useParams();
  const [b, reload, error] = useLoad(() => getBill(id), [id]);
  return (
    <div className="r-page bl">
      <NavBar title="账单明细" />
      <div className="r-scroll bl-scroll">
        {error && !b && <ErrorState message={error} onRetry={reload} />}
        {!b && !error && <Loading />}
        {b && (
          <>
            <section className="r-card bl-head bl-in">
              <span>
                <b>{b.fee_type}</b>
                <small>{b.period}</small>
              </span>
              <Pill tone={b.status === 'paid' ? 'green' : 'orange'}>
                {b.status === 'paid' ? `${b.paid_via_name}已缴` : '待缴'}
              </Pill>
            </section>
            <dl className="r-card bl-facts bl-in">
              <div>
                <dt>房屋</dt>
                <dd>{b.house}</dd>
              </div>
              <div>
                <dt>应收</dt>
                <dd>¥{money(b.amount_fen)}</dd>
              </div>
              {b.calc && (
                <div>
                  <dt>
                    <Calculator size={14} /> 怎么算的
                  </dt>
                  <dd>{b.calc}</dd>
                </div>
              )}
              {b.counter_paid_fen > 0 && (
                <div>
                  <dt>前台已收</dt>
                  <dd>¥{money(b.counter_paid_fen)}</dd>
                </div>
              )}
              {b.status === 'unpaid' ? (
                <>
                  <div>
                    <dt>还要缴</dt>
                    <dd className="bl-strong">¥{money(b.due_fen)}</dd>
                  </div>
                  <div>
                    <dt>缴费期限</dt>
                    <dd>{md(b.due_date)}前</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>缴费时间</dt>
                  <dd>{when(b.paid_at)}</dd>
                </div>
              )}
            </dl>
            {b.receipt_id && (
              <Link to={`${BASE}/receipts/${b.receipt_id}`} className="r-card bl-link bl-in">
                <ReceiptText size={18} /> 看电子收据
              </Link>
            )}
            {b.status === 'unpaid' && (
              <Link to={BASE} className="r-card bl-link bl-in">
                回缴费页勾选这笔去缴
              </Link>
            )}
            {b.status === 'paid' && b.paid_via === 'counter' && (
              <p className="bl-foot">在物业前台交的，收据是前台给的纸质收据。</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
