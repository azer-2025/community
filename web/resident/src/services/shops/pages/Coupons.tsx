import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { getMyCoupons, type MyCoupon, md } from '../api';
import { BASE } from './Home';

const STATE: Record<MyCoupon['state'], string> = { usable: '能用', used: '已用', expired: '过期了' };

/** 券还没回来：三张券卡（满减规则、店名·有效期、右边状态字） */
function CouponsSkeleton() {
  return (
    <Skeleton className="sh-list">
      {[0, 1, 2].map((i) => (
        <div key={i} className="sh-mycp">
          <span className="sh-cp-tx">
            <Sk w={['34%', '28%', '30%'][i]} h={17} r={6} style={{ margin: '4px 0' }} />
            <Sk w="78%" h={13} r={5} style={{ margin: '3px 0' }} />
          </span>
          <Sk w={28} h={13} r={5} />
        </div>
      ))}
    </Skeleton>
  );
}

/** 我的券（D-219）：领过的周边好店优惠券，能用的在前；点能用的进那家店，下单自动用 */
export default function Coupons() {
  const [items, reload, error] = useLoad(getMyCoupons);
  const sorted = items && [...items].sort((a, b) => Number(b.state === 'usable') - Number(a.state === 'usable'));
  return (
    <div className="r-page sh-page">
      <NavBar title="我的券" />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!items && !error && <CouponsSkeleton />}
        {items?.length === 0 && <div className="r-state">还没领过券，店铺页上有券的可以点「领取」</div>}
        <div className="sh-list">
          {sorted?.map((c) => {
            const body = (
              <>
                <span className="sh-cp-tx">
                  <b>{c.rule}</b>
                  <small>
                    {c.store} · {md(c.start_on)}～{md(c.end_on)}
                  </small>
                </span>
                <small>{STATE[c.state]}</small>
                {c.state === 'usable' && c.store_id && <ChevronRight size={16} />}
              </>
            );
            return c.state === 'usable' && c.store_id ? (
              <Link key={c.id} className="sh-mycp sh-cp" to={`${BASE}/store/${c.store_id}`}>
                {body}
              </Link>
            ) : (
              <div key={c.id} className="sh-mycp off">
                {body}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
