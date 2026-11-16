import { ChevronRight, ReceiptText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getPayments, money, when } from '../api';

/** 缴费记录骨架：一张卡里三条记录（费用名、时间 · 谁缴 · 几笔、金额） */
function RecordsSkeleton() {
  return (
    <Skeleton>
      <ul className="r-card bl-list">
        {[120, 72, 150].map((w) => (
          <li key={w} className="bl-row">
            <span className="bl-main">
              <span className="bl-t">
                <Sk w={w} h={17} />
                <Sk w={190} h={13} style={{ marginTop: 3 }} />
              </span>
              <Sk w={76} h={17} />
            </span>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

/** 缴费记录（A3-53）：本户线上缴过的，家人缴的也在；每条点进去是电子收据。 */
export default function Records() {
  const [list, reload, error] = useLoad(getPayments, []);
  return (
    <div className="r-page bl">
      <NavBar title="缴费记录" />
      <div className="r-scroll bl-scroll">
        {error && !list && <ErrorState message={error} onRetry={reload} />}
        {!list && !error && <RecordsSkeleton />}
        {list && !list.length && (
          <Empty>
            <ReceiptText size={32} strokeWidth={1.6} />
            <p>还没有线上缴过费</p>
            <small>在物业前台交的看前台给的纸质收据</small>
          </Empty>
        )}
        {list && list.length > 0 && (
          <ul className="r-card bl-list bl-in">
            {list.map((p) => (
              <li key={p.id} className="bl-row">
                <Link to={`${BASE}/receipts/${p.id}`} className="bl-main">
                  <span className="bl-t">
                    <b>{[...new Set(p.items.map((i) => i.fee_type))].join('、')}</b>
                    <small>
                      {when(p.paid_at)} · {p.payer}缴 · {p.items.length} 笔
                    </small>
                  </span>
                  <span className="bl-amt">
                    ¥{money(p.amount_fen)}
                    <ChevronRight size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
