import { ChevronRight, Printer } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { yuan } from '../../../pay/api';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { listPrints, type PrintOrder } from '../api';

/** 我的冲印（B3-35）：新的在前；到驿站的单直接显示取件码。 */
export default function Prints() {
  const [data, reload, error] = useLoad(listPrints);
  return (
    <div className="r-page bl-page dr-prints-page">
      <BillsHeader title="我的冲印" />
      <div className="r-scroll dr-prints-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <PrintsSkeleton />
        ) : data.items.length === 0 ? (
          <div className="dr-prints-empty">
            <Empty>
              <p>还没有冲印过。打开一件作品，点「冲印」就能印成照片或贺卡。</p>
            </Empty>
            <Link className="dr-empty-cta" to="/s/drawing/works">
              <Printer size={17} />
              挑一件作品去冲印
            </Link>
          </div>
        ) : (
          <>
            <div className="dr-prints">
              {data.items.map((o, i) => (
                <PrintRow key={o.id} order={o} index={i} />
              ))}
            </div>
            <div className="dr-prints-foot">
              <Link className="dr-empty-cta" to="/s/drawing/works">
                <Printer size={17} />
                再冲印一件作品
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PrintRow({ order, index }: { order: PrintOrder; index: number }) {
  return (
    <Link
      to={`/s/drawing/prints/${order.id}`}
      className="r-card dr-print-row"
      style={{ '--i': index } as CSSProperties}
    >
      {order.thumb ? <img src={order.thumb} alt="" /> : <span className="dr-print-ph" />}
      <div className="dr-print-mid">
        <b>
          {order.size_name} × {order.qty}
        </b>
        <small>
          {order.work_name} · ¥{yuan(order.amount_fen)}
        </small>
        {order.status === 'arrived' && <span className="dr-code-mini">取件码 {order.pickup_code}</span>}
      </div>
      <span className={`dr-pstatus ${order.status}`}>{order.status_name}</span>
      <ChevronRight size={18} className="dr-chev" />
    </Link>
  );
}

/** 冲印单列表还没回来：四行（作品小图、尺寸张数、作品名和金额、状态小胶囊、箭头） */
function PrintsSkeleton() {
  return (
    <Skeleton className="dr-prints">
      {[150, 130, 150, 130].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的四行
        <div key={i} className="r-card dr-sk-prow">
          <Sk w={56} h={56} r={12} />
          <span className="dr-print-mid dr-sk-sum">
            <Sk w={90} h={17} />
            <Sk w={w} h={13} />
          </span>
          <Sk w={56} h={22} className="dr-sk-blue" />
          <Sk w={18} h={18} r={4} />
        </div>
      ))}
    </Skeleton>
  );
}
