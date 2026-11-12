import { api } from '../../../api/client';
import { LoadError, Loading, useLoad } from '../../../components/ui';
import { ListPage, Status, type StatusMap, yuan } from '../kit';
import { pct } from '../live';

/** 中台 /api/internal/shop/coupons 的一种券（D-219），金额是分 */
interface ShopCoupon {
  id: number;
  merchant: string;
  store: string;
  rule: string;
  start_on: string;
  end_on: string;
  total: number;
  state: 'active' | 'pending' | 'full' | 'ended' | 'stopped';
  state_name: string;
  claimed: number;
  used: number;
  gmv_fen: number;
  cost_fen: number;
}

const TONE = { active: 'solid', pending: 'soft', full: 'warn', ended: 'dim', stopped: 'dim' } as const;
const LIVE = ['active', 'pending', 'full'];

/**
 * 商户优惠券（D-219）：周边好店的商户自己出钱发的满减券，存在中台、经中台内部接口现取，这里只看不改。
 * 和「会员营销」里平台出钱的营销券分开算：商户券不占营销预算，营业额按实收算在商户自己头上。
 */
export default function ShopCoupons() {
  const list = useLoad(() => api<{ items: ShopCoupon[] }>('/api/market/shop-coupons'));
  if (list.error) return <LoadError error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const rows = list.data.items;
  const S: StatusMap = Object.fromEntries(rows.map((r) => [r.state, [r.state_name, TONE[r.state]] as const]));
  const live = rows.filter((r) => LIVE.includes(r.state));
  const claimed = rows.reduce((s, r) => s + r.claimed, 0);
  const used = rows.reduce((s, r) => s + r.used, 0);
  const gmv = rows.reduce((s, r) => s + r.gmv_fen, 0) / 100;
  const cost = rows.reduce((s, r) => s + r.cost_fen, 0) / 100;
  return (
    <ListPage
      title="商户优惠券"
      live
      sub="周边好店的商户在商户端自己发的满减券，钱由商户出、不占平台营销预算；居民在店铺页领，下单自动用省钱最多的一张。数据从中台现取，这里只看。"
      stats={[
        {
          label: '在发的券',
          value: live.length,
          unit: '种',
          foot: `${new Set(live.map((r) => r.merchant)).size} 家商户在发`,
        },
        { label: '领了', value: claimed, unit: '张', foot: `一共发了 ${rows.reduce((s, r) => s + r.total, 0)} 张` },
        { label: '用了', value: used, unit: '张', foot: `领了的用掉 ${pct(claimed ? used / claimed : null)}` },
        { label: '用券的单实收', value: yuan(gmv), foot: `券减掉 ${yuan(cost)}（商户出）` },
      ]}
      tabs={[
        { value: 'live', label: '在发的', filter: (r) => LIVE.includes(r.state) },
        { value: 'all', label: '全部' },
      ]}
      search={(r) => `${r.merchant} ${r.store} ${r.rule}`}
      searchHint="搜商户、门店"
      rows={rows}
      columns={[
        {
          title: '商户 / 门店',
          render: (r) => (
            <>
              <span className="cell-title">{r.merchant}</span>
              <span className="cell-sub">{r.store}</span>
            </>
          ),
        },
        { title: '券', render: (r) => r.rule },
        {
          title: '时间',
          render: (r) => (
            <span className="sub">
              {r.start_on.slice(5)} ~ {r.end_on.slice(5)}
            </span>
          ),
          nowrap: true,
        },
        {
          title: '发 / 领 / 用',
          render: (r) => (
            <span className="num">
              {r.total} / {r.claimed} / {r.used}
            </span>
          ),
          align: 'r',
          nowrap: true,
        },
        { title: '用券的单实收', render: (r) => yuan(r.gmv_fen / 100), align: 'r' },
        { title: '券减掉', render: (r) => yuan(r.cost_fen / 100), align: 'r' },
        { title: '状态', render: (r) => <Status map={S} value={r.state} /> },
      ]}
      empty="还没有商户发券"
    />
  );
}
