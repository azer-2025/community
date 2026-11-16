import { ChevronRight, ReceiptText } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getMeta, listGroups, listProducts, type Product } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { ENTRIES } from '../look';
import { Art, cutoffText, dayShort, Hero, yuan } from '../parts';

/** 社区优选首页：暖色头卡（截单和取货时间）、四个入口、今日推荐、正在进行的接龙。 */
export default function Home() {
  const [meta] = useLoad(getMeta);
  const [daily, reloadDaily, dailyError] = useLoad(() => listProducts('daily'));
  const [groups, reloadGroups, groupsError] = useLoad(listGroups);
  const live = groups?.items.filter((g) => !g.closed);
  const picks = daily?.items.slice(0, 4);

  return (
    <div className="r-page sl-page">
      <NavBar
        title="社区优选"
        right={
          <Link to={`${BASE}/orders`} className="sl-nav-btn" aria-label="我的订单">
            <ReceiptText size={21} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll sl-scroll">
        <Hero
          title={
            <>
              家门口的
              <br />
              好菜好货
            </>
          }
          sub={
            meta
              ? `${cutoffText(meta.batch.cutoff_at)}前下单，${dayShort(meta.batch.pickup_on)} ${meta.pickup_hours} 到${meta.pickup_point.replace(/（.*）/, '')}取`
              : '今晚截单，明天到社区服务站取'
          }
          art={['🧺', '🥬', '🍊', '🥚']}
        >
          <div className="sl-hero-nums">
            {daily && groups ? (
              <>
                <span>
                  <b>{daily.items.length}</b> 样今日优选
                </span>
                <span>
                  <b>{live?.length ?? 0}</b> 个接龙进行中
                </span>
              </>
            ) : (
              <Sk w={180} h={18} r={6} />
            )}
          </div>
        </Hero>

        <nav className="sl-entries">
          {ENTRIES.map((e, i) => (
            <Link key={e.to} to={`${BASE}/${e.to}`} style={{ '--i': i } as CSSProperties}>
              <Emoji e={e.emoji} size={28} tile={54} color={e.color} />
              <b>{e.name}</b>
              <small>{e.sub}</small>
            </Link>
          ))}
        </nav>

        <div className="sl-sec-h">
          <h2>今日推荐</h2>
          <Link to={`${BASE}/daily`}>
            全部
            <ChevronRight size={15} />
          </Link>
        </div>
        {dailyError ? (
          <ErrorState message={dailyError} onRetry={reloadDaily} />
        ) : !picks ? (
          <PicksSkeleton />
        ) : picks.length === 0 ? (
          <p className="sl-empty">今天的优选还没上架</p>
        ) : (
          <div className="sl-picks">
            {picks.map((p, i) => (
              <Pick key={p.id} p={p} i={i} />
            ))}
          </div>
        )}

        <div className="sl-sec-h">
          <h2>正在进行的接龙</h2>
          <Link to={`${BASE}/group`}>
            全部
            <ChevronRight size={15} />
          </Link>
        </div>
        {groupsError ? (
          <ErrorState message={groupsError} onRetry={reloadGroups} />
        ) : !live ? (
          <Skeleton className="sl-list">
            <GroupCardSk />
          </Skeleton>
        ) : live.length === 0 ? (
          <p className="sl-empty">现在没有接龙，去「拼团接龙」发起一个吧</p>
        ) : (
          <div className="sl-list">
            {live.slice(0, 2).map((g, i) => (
              <GroupCard key={g.id} g={g} i={i} />
            ))}
          </div>
        )}
        <p className="sl-foot">{meta?.pay ?? '到自提点取货时付款，社区代收'} · 商品由社区运营挑选上架</p>
      </div>
    </div>
  );
}

/** 推荐小卡：emoji 大图、名字、规格、价钱和原价、已订几份 */
function Pick({ p, i }: { p: Product; i: number }) {
  return (
    <Link to={`${BASE}/product/${p.id}`} className="sl-card sl-pick" style={{ '--i': i } as CSSProperties}>
      <Art e={p.emoji} color={p.color} size={64} />
      <h3>{p.name}</h3>
      <p>{p.spec}</p>
      <div className="sl-price">
        <b>{yuan(p.price)}</b>
        <s>{yuan(p.orig_price)}</s>
      </div>
      <small className="sl-sold">已订 {p.booked} 份</small>
    </Link>
  );
}

function PicksSkeleton() {
  return (
    <Skeleton className="sl-picks">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sl-card sl-pick">
          <Sk w={64} h={64} r={20} />
          <SkText widths={['70%', '86%']} size={13} gap={8} style={{ marginTop: 10 }} />
          <Sk w={70} h={20} r={6} style={{ marginTop: 10 }} />
        </div>
      ))}
    </Skeleton>
  );
}
