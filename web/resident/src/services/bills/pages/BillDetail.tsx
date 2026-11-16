import { Calculator, ReceiptText } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getBill, md, money, when } from '../api';

/** 账单明细骨架：头卡（费用名、周期、状态胶囊）+ 明细卡（房屋、应收、怎么算的、前台已收、还要缴、期限六行）+ 一个链接卡 */
function BillDetailSkeleton() {
  return (
    <Skeleton>
      <section className="r-card bl-head">
        <span>
          <Sk w={88} h={19} />
          <Sk w={70} h={15} style={{ marginTop: 4 }} />
        </span>
        <Sk w={48} h={24} />
      </section>
      <div className="r-card bl-facts">
        {[
          [30, 120],
          [30, 64],
          [62, 150],
          [58, 64],
          [44, 64],
          [58, 54],
        ].map(([a, b]) => (
          <div key={`${a}-${b}`}>
            <Sk w={a} h={15} />
            <Sk w={b} h={15} />
          </div>
        ))}
      </div>
      <div className="r-card bl-link">
        <Sk w={150} h={15} />
      </div>
    </Skeleton>
  );
}

/** 一笔账单的明细：应收、怎么算的、前台已收、还要缴多少；线上缴的能看电子收据。 */
export default function BillDetail() {
  const { id = '' } = useParams();
  const [b, reload, error] = useLoad(() => getBill(id), [id]);
  return (
    <div className="r-page bl">
      <NavBar title="账单明细" />
      <div className="r-scroll bl-scroll">
        {error && !b && <ErrorState message={error} onRetry={reload} />}
        {!b && !error && <BillDetailSkeleton />}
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
