import { ChevronRight } from 'lucide-react';
import { type CSSProperties, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { ACTIVE, type LifeOrder, listOrders, rmb, when } from '../api';
import { CatIcon } from '../look';

/** 居民看到的 6 个状态（B3-41）配的颜色 */
export const TONE: Record<string, 'red' | 'orange' | 'blue' | 'green' | 'gray'> = {
  待付款: 'red',
  待接单: 'orange',
  已接单: 'blue',
  上门中: 'blue',
  已完成: 'green',
  已取消: 'gray',
};
const POLL_MS = 5000;

/** 我的订单：进行中的在前；页面开着时有进行中的单就隔几秒刷新 */
export default function Orders() {
  const [data, reload, error] = useLoad(listOrders);
  const live = !!data?.items.some((o) => ACTIVE.has(o.status));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && reload(), POLL_MS);
    return () => window.clearInterval(t);
  }, [live, reload]);
  const items = [...(data?.items ?? [])].sort((a, b) => Number(ACTIVE.has(b.status)) - Number(ACTIVE.has(a.status)));
  return (
    <div className="r-page lf">
      <NavBar title="我的订单" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <OrdersSkeleton />
        ) : items.length === 0 ? (
          <Empty>
            还没有约过上门服务
            <Link className="r-btn ghost lf-empty-btn" to="/s/life/">
              去看看有什么服务
            </Link>
          </Empty>
        ) : (
          items.map((o, i) => <Row key={o.no} o={o} i={i} />)
        )}
      </div>
    </div>
  );
}

/** 订单还没回来：几张订单卡（品类图标、服务名、上门时间·金额、状态胶囊、箭头） */
function OrdersSkeleton() {
  return (
    <Skeleton>
      {['34%', '44%', '30%', '40%'].map((w) => (
        <div key={w} className="r-card lf-order">
          <Sk w={40} h={40} r={12} />
          <span className="lf-t">
            <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
            <Sk w="66%" h={13} r={5} style={{ margin: '2px 0' }} />
          </span>
          <Sk w={52} h={22} r={11} />
          <ChevronRight size={18} className="lf-chev" />
        </div>
      ))}
    </Skeleton>
  );
}

function Row({ o, i }: { o: LifeOrder; i: number }) {
  return (
    <Link
      to={`/s/life/orders/${o.no}`}
      className="r-card lf-order lf-rise"
      style={{ '--i': Math.min(i, 8) } as CSSProperties}
    >
      <CatIcon category={o.category} size={40} />
      <span className="lf-t">
        <b>{o.service}</b>
        <small>
          {when(o.appointment_at)} · ¥{rmb(o.pay)}
        </small>
      </span>
      <Pill tone={TONE[o.resident_status] ?? 'gray'}>
        {o.status === 'finished' ? '待验收' : o.status === 'checked' ? '待评价' : o.resident_status}
      </Pill>
      <ChevronRight size={18} className="lf-chev" />
    </Link>
  );
}
