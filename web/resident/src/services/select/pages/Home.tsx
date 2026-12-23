import {
  Check,
  ChevronRight,
  Gift,
  Plus,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Sprout,
  X,
} from 'lucide-react';
import { type CSSProperties, type MouseEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, Sk, Skeleton, SourceBadge, useLoad, useToast } from '../../../components';
import { askButler, clearSelectHandoff, peekSelectHandoff } from '../../../lib/link-bus';
import { useShopLive } from '../../../lib/shop-live';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { getShopGoods, type ShopGood } from '../../shops/api';
import { BASE, getMeta, listGroups, listProducts, type Product } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { cart, useCart } from '../cart';
import { cutoffText, dayShort, yuan } from '../parts';

type Tab = 'all' | 'daily' | 'group' | 'origin';
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'daily', label: '每日优选' },
  { key: 'group', label: '拼团接龙' },
  { key: 'origin', label: '产地溯源' },
];

const NEIGHBOR_STACK = [
  { label: '李', bg: '#E6F4E1', fg: '#1F5E34' },
  { label: '王', bg: '#EFE7FA', fg: '#5B3E8C' },
  { label: '周', bg: '#FCE8D8', fg: '#8A4B24' },
];

/** 社区优选首页：纯白 Apple 画布 + 双格柔灰 Bento 摘要卡 + 今日主推大横卡 + 白色滑动玻璃分段 + 统一柔灰 2 列好物网格。 */
export default function Home() {
  const navigate = useNavigate();
  const toast = useToast();
  const bag = useCart();
  const [tab, setTab] = useState<Tab>('all');
  const [handoff, setHandoff] = useState(peekSelectHandoff);
  const [meta] = useLoad(getMeta);
  const [daily, reloadDaily, dailyError] = useLoad(() => listProducts('daily'));
  const [groups, reloadGroups, groupsError] = useLoad(listGroups);
  const [shopGoods, reloadShopGoods, shopGoodsError] = useLoad(() => getShopGoods(12));
  useShopLive(reloadShopGoods);

  const products = daily?.items ?? [];
  const spotlight = products[0] ?? null;
  const gridAll = useMemo(() => (spotlight ? products.slice(1, 7) : products.slice(0, 6)), [products, spotlight]);
  const liveGroups = useMemo(() => groups?.items.filter((g) => !g.closed) ?? [], [groups]);
  const origins = useMemo(() => products.filter((p) => p.has_origin), [products]);
  const totalBooked = useMemo(() => products.reduce((sum, p) => sum + (p.booked || 0), 0), [products]);

  const quickAdd = (e: MouseEvent, p: Product) => {
    e.preventDefault();
    e.stopPropagation();
    if (p.left < 1) return;
    cart.add(p.id);
    toast(`已加入「${p.name}」`);
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '问 AI 管家挑好货',
      icon: <Sparkles size={17} strokeWidth={2} />,
      onClick: () =>
        askButler(navigate, {
          prompt: `今天社区优选有：${products
            .slice(0, 8)
            .map((p) => p.name)
            .join(
              '、',
            )}。${handoff?.items.length ? `我还需要备：${handoff.items.slice(0, 6).join('、')}。` : ''}帮我推荐怎么买最划算、够一家人吃？`,
          source: { kind: 'link', label: '社区优选', to: `${BASE}/` },
        }),
    },
    {
      key: 'orders',
      label: '我的订单',
      icon: <ReceiptText size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/orders`),
    },
    {
      key: 'new-group',
      label: '发起邻居接龙',
      icon: <Plus size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/group/new`),
    },
    {
      key: 'daily',
      label: '全部每日优选',
      icon: <ShoppingBag size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/daily`),
    },
    {
      key: 'gift',
      label: '节日礼盒',
      icon: <Gift size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/gift`),
    },
    {
      key: 'origin',
      label: '产地溯源馆',
      icon: <Sprout size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/origin`),
    },
    {
      key: 'reload',
      label: '刷新货架',
      icon: <RefreshCw size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        reloadDaily();
        reloadGroups();
      },
    },
  ];

  const activeIdx = Math.max(
    0,
    TABS.findIndex((t) => t.key === tab),
  );

  const pickupShort = meta ? meta.pickup_point.replace(/（.*）/, '') : '社区服务站';
  const spotSave = spotlight ? Math.round((spotlight.orig_price - spotlight.price) * 100) / 100 : 0;
  const spotPct =
    spotlight && spotlight.stock > 0 ? Math.min(100, Math.round((spotlight.booked / spotlight.stock) * 100)) : 0;

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="社区优选" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />

      <div className="r-scroll sl-scroll">
        <div className="sl-b-wrap">
          {handoff && (
            <div className="src-handoff-bar sl-a-in" style={{ marginBottom: 0 }}>
              <div className="src-handoff-left">
                <SourceBadge {...handoff.source} />
                <span>
                  {handoff.items.length > 0 ? `待备：${handoff.items.slice(0, 5).join('、')}` : '已关联今日采购清单'}
                </span>
              </div>
              <button
                type="button"
                className="src-handoff-x"
                aria-label="关闭待备提示"
                onClick={() => {
                  clearSelectHandoff();
                  setHandoff(null);
                }}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* ① 双格轻柔灰 Bento 摘要卡 */}
          <section className="sl-b-bento sl-a-in" style={{ '--i': 0 } as CSSProperties}>
            <Link to={`${BASE}/daily`} className="sl-b-kpi">
              <div className="sl-b-kpi-top">
                <span className="sl-b-dot" aria-hidden="true" />
                <span>今日截单</span>
              </div>
              <strong>{meta ? cutoffText(meta.batch.cutoff_at) : '今晚 22:00'}</strong>
              <small>{meta ? `${dayShort(meta.batch.pickup_on)}取 · ${pickupShort}` : '明日自提 · 货到付款'}</small>
            </Link>

            <Link to={`${BASE}/group`} className="sl-b-kpi">
              <div className="sl-b-kpi-top">
                <span>邻里接龙</span>
                <div className="sl-b-avatars" aria-hidden="true">
                  {NEIGHBOR_STACK.map((n) => (
                    <span key={n.label} style={{ background: n.bg, color: n.fg }}>
                      {n.label}
                    </span>
                  ))}
                </div>
              </div>
              <strong>{liveGroups.length} 个进行中</strong>
              <small>本批已订 {totalBooked} 份好物</small>
            </Link>
          </section>

          {/* ② 今日主推大横卡 */}
          <section className="sl-a-in" style={{ '--i': 1 } as CSSProperties}>
            {dailyError ? (
              <ErrorState message={dailyError} onRetry={reloadDaily} />
            ) : !daily ? (
              <Skeleton>
                <div className="sl-b-spot">
                  <Sk w={88} h={88} r={20} />
                  <div style={{ flex: 1, display: 'grid', gap: 8 }}>
                    <Sk w={64} h={16} r={999} />
                    <Sk w="72%" h={18} r={6} />
                    <Sk w="100%" h={5} r={999} />
                    <Sk w={96} h={20} r={6} />
                  </div>
                </div>
              </Skeleton>
            ) : spotlight ? (
              <Link to={`${BASE}/product/${spotlight.id}`} className="sl-b-spot">
                <div className="sl-b-spot-art">
                  <Emoji e={spotlight.emoji} size={52} />
                </div>
                <div className="sl-b-spot-body">
                  <div className="sl-b-spot-tags">
                    <span className="sl-b-tag-main">今日主推</span>
                    {spotSave > 0 && (
                      <span className="sl-b-tag-save">省 ¥{spotSave.toFixed(2).replace(/\.00$/, '')}</span>
                    )}
                  </div>
                  <h2>{spotlight.name}</h2>
                  <p className="sl-b-spot-spec">{spotlight.spec}</p>
                  <div className="sl-b-meter" aria-hidden="true">
                    <span style={{ width: `${spotPct}%` }} />
                  </div>
                  <div className="sl-b-spot-foot">
                    <div className="sl-b-price">
                      <b>{yuan(spotlight.price)}</b>
                      {spotlight.orig_price > spotlight.price && <s>{yuan(spotlight.orig_price)}</s>}
                    </div>
                    <button
                      type="button"
                      className={`sl-b-add-pill${bag[spotlight.id] ? ' is-in' : ''}`}
                      disabled={spotlight.left < 1}
                      onClick={(e) => quickAdd(e, spotlight)}
                    >
                      {bag[spotlight.id] ? <Check size={14} strokeWidth={2.6} /> : <Plus size={14} strokeWidth={2.6} />}
                      {spotlight.left < 1 ? '已售罄' : bag[spotlight.id] ? `已加 ${bag[spotlight.id]}` : '加购'}
                    </button>
                  </div>
                </div>
              </Link>
            ) : null}
          </section>

          {/* ②.5 社区商家好物：商户端上架后实时出现在这里，点进去回周边好店下单 */}
          <section className="sl-a-in" style={{ '--i': 2 } as CSSProperties}>
            <div className="sl-a-h2-row">
              <h2>社区商家好物</h2>
              <Link to="/s/shops">
                去周边好店
                <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
              </Link>
            </div>
            {shopGoodsError ? (
              <ErrorState message={shopGoodsError} onRetry={reloadShopGoods} />
            ) : !shopGoods ? (
              <Skeleton>
                <div className="sl-a-grid">
                  {[0, 1, 2, 3].map((n) => (
                    <div className="sl-a-tile" key={n}>
                      <div className="sl-a-tile-art">
                        <Sk w={48} h={48} r={16} />
                      </div>
                      <Sk w="76%" h={15} r={6} />
                      <Sk w="52%" h={12} r={6} />
                    </div>
                  ))}
                </div>
              </Skeleton>
            ) : shopGoods.length === 0 ? (
              <p className="sl-empty">附近商户还没有上架商品</p>
            ) : (
              <div className="sl-a-grid">
                {shopGoods.map((g) => (
                  <ShopGoodTile key={g.id} good={g} />
                ))}
              </div>
            )}
          </section>

          {/* ③ 纯白滑动液态玻璃分段条（对齐生活记账 / 学习规划） */}
          <div className="sl-a-tabs sl-a-in" style={{ '--i': 2 } as CSSProperties} role="tablist" aria-label="筛选分类">
            <span
              className="sl-a-tabs-thumb"
              aria-hidden="true"
              style={{ transform: `translate3d(${activeIdx * 100}%, 0, 0)` }}
            />
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={`sl-a-tab${tab === t.key ? ' is-on' : ''}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* ④ 筛选内容区 */}
          <div key={tab} className="sl-a-pane sl-b-pane">
            {(tab === 'all' || tab === 'group') && (
              <section>
                <div className="sl-a-h2-row">
                  <h2>邻居实时接龙</h2>
                  <Link to={`${BASE}/group`}>
                    发起 / 全部
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </div>
                {groupsError ? (
                  <ErrorState message={groupsError} onRetry={reloadGroups} />
                ) : !groups ? (
                  <Skeleton>
                    <GroupCardSk />
                  </Skeleton>
                ) : liveGroups.length === 0 ? (
                  <p className="sl-empty">暂无进行中的接龙，点右上角发起一个吧</p>
                ) : (
                  <div className="sl-a-chains">
                    {(tab === 'all' ? liveGroups.slice(0, 2) : liveGroups).map((g, i) => (
                      <GroupCard key={g.id} g={g} i={i} />
                    ))}
                  </div>
                )}
              </section>
            )}

            {(tab === 'all' || tab === 'daily') && (
              <section>
                <div className="sl-a-h2-row">
                  <h2>每日优选好物</h2>
                  <Link to={`${BASE}/daily`}>
                    全部 {products.length} 样
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </div>
                <ProductGrid list={tab === 'all' ? gridAll : products} bag={bag} onAdd={quickAdd} />
              </section>
            )}

            {tab === 'origin' && (
              <section>
                <div className="sl-a-h2-row">
                  <h2>产地直发溯源</h2>
                  <Link to={`${BASE}/origin`}>
                    溯源馆
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </div>
                {origins.length === 0 ? (
                  <p className="sl-empty">暂无带溯源档案的商品</p>
                ) : (
                  <ProductGrid list={origins} bag={bag} onAdd={quickAdd} />
                )}
              </section>
            )}
          </div>

          <p className="sl-foot" style={{ marginTop: 4 }}>
            {meta?.pay ?? '到自提点取货时付款，社区代收'} · 物业优选上架
          </p>
        </div>
      </div>
    </div>
  );
}

function ShopGoodTile({ good }: { good: ShopGood }) {
  return (
    <Link to={`/s/shops/store/${good.store.id}`} className="sl-a-tile sl-shop-good">
      <div className="sl-a-tile-art sl-shop-good-art">
        {good.thumb ? (
          <img src={good.thumb} alt="" loading="lazy" />
        ) : (
          <ShoppingBag size={34} strokeWidth={1.7} aria-hidden="true" />
        )}
      </div>
      <h3>{good.name}</h3>
      <p>{good.store.name}</p>
      <div className="sl-a-tile-foot">
        <div>
          <b>{yuan(good.price_fen / 100)}</b>
          <small>{good.store.open_now ? '到店下单' : '休息中'}</small>
        </div>
      </div>
    </Link>
  );
}

function ProductGrid({
  list,
  bag,
  onAdd,
}: {
  list: Product[];
  bag: Record<number, number>;
  onAdd: (e: MouseEvent, p: Product) => void;
}) {
  if (list.length === 0) return <p className="sl-empty">今天的优选还没上架</p>;
  return (
    <div className="sl-a-grid">
      {list.map((p) => {
        const save = Math.round((p.orig_price - p.price) * 100) / 100;
        const count = bag[p.id] ?? 0;
        return (
          <Link key={p.id} to={`${BASE}/product/${p.id}`} className="sl-a-tile">
            <div className="sl-a-tile-art">
              {save > 0 && <span className="sl-b-chip-save">省 ¥{save.toFixed(2).replace(/\.00$/, '')}</span>}
              {p.has_origin && !save && <span className="sl-b-chip-origin">溯源</span>}
              <Emoji e={p.emoji} size={48} />
            </div>
            <h3>{p.name}</h3>
            <p>{p.spec}</p>
            <div className="sl-a-tile-foot">
              <div>
                <b>{yuan(p.price)}</b>
                <small>已订 {p.booked}</small>
              </div>
              <button
                type="button"
                className={`sl-b-add-dot${count > 0 ? ' is-in' : ''}`}
                aria-label={`加入 ${p.name}`}
                disabled={p.left < 1}
                onClick={(e) => onAdd(e, p)}
              >
                {count > 0 ? <span>{count}</span> : <Plus size={15} strokeWidth={2.5} />}
              </button>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
