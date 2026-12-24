import {
  ChevronRight,
  Gift,
  Plus,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Sprout,
  Store as StoreIcon,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SourceBadge, useLoad } from '../../../components';
import { askButler, clearSelectHandoff, peekSelectHandoff } from '../../../lib/link-bus';
import { useShopLive } from '../../../lib/shop-live';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { getPosts, getShopGoods, type Post, postLines, type ShopGood } from '../../shops/api';
import { BASE, listGroups } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { goodEmoji, yuan } from '../parts';

type Tab = 'all' | 'goods' | 'activity' | 'knowledge';
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'goods', label: '商品' },
  { key: 'activity', label: '活动' },
  { key: 'knowledge', label: '知识' },
];
const FEATURED = 3;

/**
 * 社区优选首页：社区门店的当季货架。
 * 顶部大图 + 主推内容 → 全部/商品/活动/知识四栏 → 全部商品 / 邻居接龙 / 社区知识。
 * 商品来自周边好店，点进商品详情看门店、实时订单、邻居点评和详情描述，再回到门店下单。
 */
export default function Home() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('all');
  const [handoff, setHandoff] = useState(peekSelectHandoff);
  const [goods, reloadGoods, goodsError] = useLoad(() => getShopGoods(100));
  const [groups, reloadGroups, groupsError] = useLoad(listGroups);
  const [posts, reloadPosts, postsError] = useLoad(getPosts);
  useShopLive(reloadGoods);

  const allGoods = useMemo(() => goods ?? [], [goods]);
  const featured = useMemo(() => {
    const withPhoto = allGoods.filter((g) => g.photo || g.thumb);
    const noPhoto = allGoods.filter((g) => !g.photo && !g.thumb);
    return [...withPhoto, ...noPhoto].slice(0, FEATURED);
  }, [allGoods]);
  const hero = featured[0];
  const liveGroups = useMemo(() => groups?.items.filter((g) => !g.closed) ?? [], [groups]);
  const activeIdx = Math.max(
    0,
    TABS.findIndex((t) => t.key === tab),
  );

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '问 AI 管家挑好货',
      icon: <Sparkles size={17} strokeWidth={2} />,
      onClick: () =>
        askButler(navigate, {
          prompt: `社区优选有：${allGoods
            .slice(0, 8)
            .map((g) => `${g.name}（${g.store.name}）`)
            .join(
              '、',
            )}。${handoff?.items.length ? `我还需要备：${handoff.items.slice(0, 6).join('、')}。` : ''}帮我推荐怎么买最划算、够一家人吃？`,
          source: { kind: 'link', label: '社区优选', to: `${BASE}/` },
        }),
    },
    {
      key: 'shop',
      label: '全部周边好店',
      icon: <StoreIcon size={17} strokeWidth={2} />,
      onClick: () => navigate('/s/shops'),
    },
    {
      key: 'shop-orders',
      label: '周边好店订单',
      icon: <ReceiptText size={17} strokeWidth={2} />,
      onClick: () => navigate('/s/shops/orders'),
    },
    {
      key: 'orders',
      label: '社区优选订单',
      icon: <ReceiptText size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/orders`),
    },
    {
      key: 'daily',
      label: '全部每日优选',
      icon: <ShoppingBag size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/daily`),
    },
    {
      key: 'new-group',
      label: '发起邻居接龙',
      icon: <Plus size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => navigate(`${BASE}/group/new`),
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
        reloadGoods();
        reloadGroups();
        reloadPosts();
      },
    },
  ];

  const heroInner = (
    <div className="sf-hero">
      {hero?.photo || hero?.thumb ? (
        <img src={hero.photo || hero.thumb || ''} alt={hero.name} />
      ) : (
        <div className="sf-hero-fallback" aria-hidden="true">
          <span className="sf-hero-fruit">🍊</span>
          <span className="sf-hero-fruit sf-hero-fruit-2">🍓</span>
          <span className="sf-hero-fruit sf-hero-fruit-3">🥬</span>
        </div>
      )}
      <div className="sf-hero-shade" aria-hidden="true" />
      <div className="sf-hero-copy">
        <h1>每一口都是当季味道</h1>
        <p>社区门店直供 · 新鲜看得见</p>
      </div>
    </div>
  );

  return (
    <div className="r-page sl-page bl-page sf-home">
      <BillsHeader title="社区优选" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />

      <div className="r-scroll sl-scroll">
        {hero ? (
          <Link to={`${BASE}/goods/${hero.id}`} className="sf-hero-link">
            {heroInner}
          </Link>
        ) : (
          heroInner
        )}

        <div className="sf-sheet">
          <div className="sl-b-wrap sf-wrap">
            {handoff && (
              <div className="src-handoff-bar" style={{ marginBottom: 0 }}>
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

            <section>
              <div className="sl-a-h2-row">
                <h2>主推内容</h2>
                <button type="button" className="sf-more" onClick={() => setTab('goods')}>
                  全部商品
                  <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
              {goodsError ? (
                <ErrorState message={goodsError} onRetry={reloadGoods} />
              ) : !goods ? (
                <FeatureSkeleton />
              ) : featured.length === 0 ? (
                <p className="sl-empty">附近商户还没有上架商品</p>
              ) : (
                <div className="sf-featured-row">
                  {featured.map((good) => (
                    <FeatureCard key={good.id} good={good} />
                  ))}
                </div>
              )}
            </section>

            <div className="sl-a-tabs sf-tabs" role="tablist" aria-label="社区优选分类">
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

            <div key={tab} className="sl-a-pane">
              {(tab === 'all' || tab === 'goods') && (
                <section>
                  <div className="sl-a-h2-row">
                    <h2>全部商品</h2>
                    <span className="sf-count">{allGoods.length} 件</span>
                  </div>
                  {goodsError ? (
                    <ErrorState message={goodsError} onRetry={reloadGoods} />
                  ) : !goods ? (
                    <GoodGridSkeleton />
                  ) : allGoods.length === 0 ? (
                    <p className="sl-empty">附近商户还没有上架商品</p>
                  ) : (
                    <div className="sl-a-grid">
                      {allGoods.map((good) => (
                        <GoodTile key={good.id} good={good} />
                      ))}
                    </div>
                  )}
                  {tab === 'all' && posts && posts.length > 0 && (
                    <div className="sf-all-knowledge">
                      <div className="sl-a-h2-row">
                        <h2>社区知识</h2>
                        <button type="button" className="sf-more" onClick={() => setTab('knowledge')}>
                          全部知识
                          <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      </div>
                      <KnowledgeGrid posts={posts.slice(0, 2)} />
                    </div>
                  )}
                </section>
              )}

              {tab === 'activity' && (
                <section>
                  <div className="sl-a-h2-row">
                    <h2>邻居接龙</h2>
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
                      {liveGroups.slice(0, 4).map((g, i) => (
                        <GroupCard key={g.id} g={g} i={i} />
                      ))}
                    </div>
                  )}
                </section>
              )}

              {tab === 'knowledge' && (
                <section>
                  <div className="sl-a-h2-row">
                    <h2>社区知识</h2>
                    <Link to="/s/shops">
                      周边好店
                      <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                    </Link>
                  </div>
                  {postsError ? (
                    <ErrorState message={postsError} onRetry={reloadPosts} />
                  ) : !posts ? (
                    <KnowledgeSkeleton />
                  ) : posts.length === 0 ? (
                    <p className="sl-empty">还没有商户发布知识内容</p>
                  ) : (
                    <KnowledgeGrid posts={posts.slice(0, 6)} />
                  )}
                </section>
              )}
            </div>

            <p className="sl-foot" style={{ marginTop: 0 }}>
              社区门店直供 · 到店自提或送货上门 · 商品、订单、评价实时同步
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeatureCard({ good }: { good: ShopGood }) {
  return (
    <Link to={`${BASE}/goods/${good.id}`} className="sf-feature-card">
      <div className="sf-feature-head">
        <b>{good.name}</b>
        <span>{yuan(good.price_fen / 100)}</span>
      </div>
      <div className="sf-feature-art">
        {good.photo || good.thumb ? (
          <img src={good.photo || good.thumb || ''} alt="" loading="lazy" />
        ) : (
          <span className="sf-feature-emoji" aria-hidden="true">
            {goodEmoji(good.category, good.name)}
          </span>
        )}
      </div>
    </Link>
  );
}

function GoodTile({ good }: { good: ShopGood }) {
  return (
    <Link to={`${BASE}/goods/${good.id}`} className="sl-a-tile sl-shop-good sf-good-tile">
      <div className="sl-a-tile-art sl-shop-good-art">
        {good.thumb || good.photo ? (
          <img src={good.thumb || good.photo || ''} alt="" loading="lazy" />
        ) : (
          <span className="sf-good-emoji" aria-hidden="true">
            {goodEmoji(good.category, good.name)}
          </span>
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

function KnowledgeGrid({ posts }: { posts: Post[] }) {
  return (
    <div className="sf-knowledge-grid">
      {posts.map((post) => (
        <KnowledgeCard key={post.id} post={post} />
      ))}
    </div>
  );
}

function KnowledgeCard({ post }: { post: Post }) {
  const cover = post.images[0]?.url;
  return (
    <Link to={`/s/shops/post/${post.id}`} className="sf-knowledge-card">
      {cover && <img className="sf-knowledge-bg" src={cover} alt="" loading="lazy" />}
      <span className="sf-knowledge-kicker">— 知识 —</span>
      <h3>{post.title || postLines(post).split('\n')[0].slice(0, 28)}</h3>
    </Link>
  );
}

function FeatureSkeleton() {
  return (
    <Skeleton>
      <div className="sf-featured-row">
        {[0, 1, 2].map((n) => (
          <div key={n} className="sf-feature-card">
            <Sk w="70%" h={14} r={5} />
            <Sk w="46%" h={18} r={5} />
            <Sk w="100%" h={96} r={16} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function GoodGridSkeleton() {
  return (
    <Skeleton>
      <div className="sl-a-grid">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="sl-a-tile">
            <div className="sl-a-tile-art">
              <Sk w={48} h={48} r={16} />
            </div>
            <Sk w="76%" h={15} r={6} />
            <Sk w="52%" h={12} r={6} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function KnowledgeSkeleton() {
  return (
    <Skeleton>
      <div className="sf-knowledge-grid">
        {[0, 1].map((n) => (
          <div key={n} className="sf-knowledge-card">
            <Sk w="38%" h={12} r={999} />
            <Sk w="86%" h={20} r={6} />
            <Sk w="62%" h={20} r={6} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
