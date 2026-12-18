import {
  ChevronLeft,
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
import { type CSSProperties, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, Sk, Skeleton, SourceBadge, useLoad } from '../../../components';
import { askButler, clearSelectHandoff, peekSelectHandoff } from '../../../lib/link-bus';
import { BillsGlassMenu, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, getMeta, listGroups, listProducts, type Product } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { cutoffText, dayShort, yuan } from '../parts';

type Tab = 'all' | 'daily' | 'group' | 'origin';
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'daily', label: '每日优选' },
  { key: 'group', label: '拼团接龙' },
  { key: 'origin', label: '产地溯源' },
];

const PASTEL_TILE = ['#FBEFC8', '#E6F4E1', '#FCE4D4', '#DCEBFA', '#E7E0F6', '#D6F3E7', '#FADCEB'];
function tileBg(id: number) {
  return PASTEL_TILE[id % PASTEL_TILE.length];
}

/** 社区优选首页：复刻参考图「每一口都是当季味道」画报头 + 主推内容 3 卡 + 浅草绿液态玻璃丝滑筛选 + 好物与接龙流。 */
export default function Home() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('all');
  const [handoff, setHandoff] = useState(peekSelectHandoff);
  const [meta] = useLoad(getMeta);
  const [daily, reloadDaily, dailyError] = useLoad(() => listProducts('daily'));
  const [groups, reloadGroups, groupsError] = useLoad(listGroups);

  const products = daily?.items ?? [];
  const featured = useMemo(() => products.slice(0, 5), [products]);
  const liveGroups = useMemo(() => groups?.items.filter((g) => !g.closed) ?? [], [groups]);
  const origins = useMemo(() => products.filter((p) => p.has_origin), [products]);

  const handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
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

  return (
    <div className="r-page sl-page bl-page">
      <div className="sl-a-float-nav">
        <button type="button" className="bl-circle-btn" aria-label="返回" onClick={handleBack}>
          <ChevronLeft size={21} strokeWidth={2.2} />
        </button>
        <BillsGlassMenu items={menuItems} ariaLabel="更多操作" />
      </div>

      <div className="r-scroll sl-scroll">
        {/* ① 顶部浅草绿晨光画报头 */}
        <header className="sl-a-banner">
          <div className="sl-a-plate" aria-hidden="true">
            <Emoji e="🍊" size={44} />
            <Emoji e="🍓" size={46} />
            <Emoji e="🍒" size={42} />
          </div>
          <div className="sl-a-banner-tx sl-a-in" style={{ '--i': 0 } as CSSProperties}>
            <h1>每一口都是当季味道</h1>
            <p>
              {meta
                ? `${cutoffText(meta.batch.cutoff_at)}截单 · ${dayShort(meta.batch.pickup_on)} ${meta.pickup_hours} 到${meta.pickup_point.replace(/（.*）/, '')}取`
                : '物业每日优选 · 今日订明日自提 · 取货时付款'}
            </p>
          </div>
        </header>

        {/* ② 浅灰白圆角承接层 */}
        <div className="sl-a-sheet">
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
          {/* 主推内容（参考图 1 横向 3 卡） */}
          <section className="sl-a-in" style={{ '--i': 1 } as CSSProperties}>
            <div className="sl-a-h2-row" style={{ marginBottom: 10 }}>
              <h2>主推内容</h2>
              <Link to={`${BASE}/daily`}>
                全部
                <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
              </Link>
            </div>
            {dailyError ? (
              <ErrorState message={dailyError} onRetry={reloadDaily} />
            ) : !daily ? (
              <Skeleton>
                <div className="sl-a-rail">
                  {[0, 1, 2].map((k) => (
                    <div key={k} className="sl-a-feat">
                      <Sk w={72} h={15} r={5} />
                      <Sk w={48} h={16} r={5} />
                      <Sk w="100%" h={76} r={14} />
                    </div>
                  ))}
                </div>
              </Skeleton>
            ) : (
              <div className="sl-a-rail" data-no-drawer>
                {featured.map((p) => (
                  <Link key={p.id} to={`${BASE}/product/${p.id}`} className="sl-a-feat">
                    <div>
                      <b>{p.name}</b>
                      <div className="sl-a-feat-price">
                        <span>{yuan(p.price)}</span>
                        <small>起</small>
                      </div>
                    </div>
                    <div className="sl-a-feat-art" style={{ background: tileBg(p.id) }}>
                      <Emoji e={p.emoji} size={44} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* 浅草绿液态玻璃丝滑筛选胶囊 */}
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

          {/* 筛选内容区 */}
          <div key={tab} className="sl-a-pane" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {(tab === 'all' || tab === 'group') && (
              <section>
                <div className="sl-a-h2-row" style={{ marginBottom: 10 }}>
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
                <div className="sl-a-h2-row" style={{ marginBottom: 10 }}>
                  <h2>每日优选好物</h2>
                  <Link to={`${BASE}/daily`}>
                    全部 {products.length} 样
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </div>
                <ProductGrid list={tab === 'all' ? products.slice(0, 6) : products} />
              </section>
            )}

            {tab === 'origin' && (
              <section>
                <div className="sl-a-h2-row" style={{ marginBottom: 10 }}>
                  <h2>产地直发溯源</h2>
                  <Link to={`${BASE}/origin`}>
                    溯源馆
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </div>
                {origins.length === 0 ? (
                  <p className="sl-empty">暂无带溯源档案的商品</p>
                ) : (
                  <ProductGrid list={origins} />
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

function ProductGrid({ list }: { list: Product[] }) {
  if (list.length === 0) return <p className="sl-empty">今天的优选还没上架</p>;
  return (
    <div className="sl-a-grid">
      {list.map((p) => (
        <Link key={p.id} to={`${BASE}/product/${p.id}`} className="sl-a-tile">
          <div className="sl-a-tile-art" style={{ background: tileBg(p.id) }}>
            <Emoji e={p.emoji} size={52} />
          </div>
          <h3>{p.name}</h3>
          <p>{p.spec}</p>
          <div className="sl-a-tile-foot">
            <b>{yuan(p.price)}</b>
            <small>已订 {p.booked} 份</small>
          </div>
        </Link>
      ))}
    </div>
  );
}
