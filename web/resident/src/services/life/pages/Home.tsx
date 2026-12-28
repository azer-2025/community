import { ArrowDownUp, ChevronRight, ClipboardList, Gift } from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleChipGroup, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import {
  ACTIVE,
  type Benefits,
  claimCoupon,
  getBenefits,
  getServices,
  type LifeService,
  listOrders,
  minutesText,
  rmb,
  type Sort,
} from '../api';
import { CatIcon, Stars } from '../look';

const ALL = '全部';
const SORTS: { key: Sort; label: string }[] = [
  { key: '', label: '推荐' },
  { key: 'rating', label: '评分高' },
  { key: 'price_asc', label: '便宜的' },
  { key: 'price_desc', label: '贵的' },
];

/** 生活助手首页（B1-34、B3-38、B5-40）：会员权益和券、我的订单、按品类看服务，按评分 / 价格排，进比价、预约。 */
export default function Home() {
  const [sort, setSort] = useState<Sort>('');
  const [catalog, reloadCatalog, catalogError] = useLoad(() => getServices(sort), [sort]);
  const [perks, setPerks] = useState<Benefits | null>(null);
  const [, , perksError] = useLoad(() => getBenefits().then(setPerks));
  const [orders, , ordersError] = useLoad(listOrders);
  const [category, setCategory] = useState(ALL);
  const error = catalogError || perksError || ordersError;

  const open = (catalog?.items ?? []).filter((s) => s.available);
  const categories = [ALL, ...(catalog?.categories ?? []).filter((c) => open.some((s) => s.category === c))];
  const shown = category === ALL ? open : open.filter((s) => s.category === category);
  const off = (catalog?.items ?? []).filter((s) => !s.available);
  const active = useMemo(() => (orders?.items ?? []).filter((o) => ACTIVE.has(o.status)), [orders]);

  return (
    <div className="r-page lf">
      <NavBar
        title="生活服务"
        right={
          <Link to="orders" className="lf-nav-link" aria-label="我的订单">
            <ClipboardList size={22} />
          </Link>
        }
      />
      <div className="r-scroll">
        <div className="lf-trust">
          <Emoji e="🛡️" size={22} />
          <span>
            <b>平台统一价 · 服务商都核验过资质</b>
            <small>先付款后派单，接单前取消全额退</small>
          </span>
        </div>
        {error && <ErrorState message={error} onRetry={reloadCatalog} />}
        <Perks
          b={perks}
          onClaimed={(b) => {
            setPerks(b);
            reloadCatalog();
          }}
        />
        {orders && orders.items.length > 0 && (
          <Link to="orders" className="r-card lf-mine">
            <span>
              <b>我的订单</b>
              <small>{active.length ? `${active.length} 单进行中` : `共 ${orders.items.length} 单`}</small>
            </span>
            {active[0] && (
              <em>
                {active[0].service} · {active[0].resident_status}
              </em>
            )}
            <ChevronRight size={18} />
          </Link>
        )}
        {!catalog && !error ? (
          <CatalogSkeleton />
        ) : catalog ? (
          <>
            <AppleChipGroup
              ariaLabel="按服务分类筛选"
              variant="chips"
              layout="scroll"
              options={categories}
              value={category}
              onChange={setCategory}
            />
            <div className="lf-bar">
              <b>{shown.length} 项服务</b>
              <span className="lf-sorts">
                <ArrowDownUp size={14} />
                <AppleChipGroup<Sort>
                  ariaLabel="排序方式"
                  variant="chips"
                  layout="scroll"
                  options={SORTS.map((s) => ({ value: s.key, label: s.label }))}
                  value={sort}
                  onChange={setSort}
                />
              </span>
            </div>
            {category !== ALL && (
              <Link to={`compare/${encodeURIComponent(category)}`} className="lf-cmp-entry">
                <Emoji e="⚖️" size={20} />
                <span>比一比{category}的价目和服务商口碑</span>
                <ChevronRight size={16} />
              </Link>
            )}
            <div className="lf-list" key={`${category}:${sort}`}>
              {shown.map((s, i) => (
                <ServiceCard key={s.service} s={s} i={i} />
              ))}
            </div>
            {off.length > 0 && (
              <>
                <div className="lf-st">暂未开通 · 服务商入驻后就能约</div>
                <div className="lf-off">
                  {off.map((s) => (
                    <span key={s.service}>{s.service}</span>
                  ))}
                </div>
              </>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** 服务目录还没回来：品类一排胶囊、「几项服务 + 排序」一行、四张服务卡（品类图标、服务名、品类·时长、评分和标签、右边价格） */
function CatalogSkeleton() {
  return (
    <Skeleton>
      <div className="lf-cats">
        {[58, 86, 86, 86, 86].map((w, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
          <Sk key={k} w={w} h={34} r={17} />
        ))}
      </div>
      <div className="lf-bar">
        <Sk w={72} h={15} r={5} />
        <Sk w={190} h={22} r={8} />
      </div>
      <div className="lf-list">
        {['46%', '30%', '28%', '34%'].map((w) => (
          <div key={w} className="lf-card">
            <Sk w={44} h={44} r={14} />
            <span className="lf-t">
              <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
              <Sk w="58%" h={13} r={5} style={{ margin: '2px 0' }} />
              <span className="lf-sk-tags">
                <Sk w={36} h={14} r={5} />
                <Sk w={56} h={18} r={6} />
                <Sk w={44} h={18} r={6} />
              </span>
            </span>
            <span className="lf-p">
              <Sk w={34} h={12} r={4} style={{ marginBottom: 4 }} />
              <Sk w={52} h={20} r={6} />
            </span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function ServiceCard({ s, i }: { s: LifeService; i: number }) {
  return (
    <Link
      to={`book?service=${encodeURIComponent(s.service)}`}
      className="lf-card lf-rise"
      style={{ '--i': Math.min(i, 8) } as CSSProperties}
    >
      <CatIcon category={s.category} />
      <span className="lf-t">
        <b>{s.service}</b>
        <small>
          {s.category} · {minutesText(s.minutes)}
        </small>
        <span className="lf-tags">
          {s.rating !== null && <Stars value={s.rating} />}
          <i>{s.providers.length} 家可接</i>
          {s.offer && <i className="save">省 ¥{rmb(s.offer.off)}</i>}
        </span>
      </span>
      <span className="lf-p">
        {s.offer && <s>¥{rmb(s.price)}</s>}
        <b>
          <i>¥</i>
          {rmb(s.offer?.pay ?? s.price)}
        </b>
      </span>
    </Link>
  );
}

/** 会员卡和券（D-212）：今天有效的会员卡、推给我的券，点领取 */
function Perks({ b, onClaimed }: { b: Benefits | null; onClaimed: (b: Benefits) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(0);
  if (!b || (!b.cards.length && !b.coupons.length)) return null;
  const claim = (id: number) => {
    setBusy(id);
    claimCoupon(id).then(
      (n) => {
        setBusy(0);
        onClaimed(n);
        toast('领好了，下单自动用');
      },
      (e: Error) => {
        setBusy(0);
        toast(e.message);
      },
    );
  };
  return (
    <div className="lf-perks">
      {b.cards.map((c) => (
        <div key={c.name} className="lf-member">
          <b>{c.name}</b>
          <small>
            {c.discount < 1 ? `${+(c.discount * 10).toFixed(1)} 折` : '专属服务'} · {c.end_on} 到期
          </small>
        </div>
      ))}
      {b.coupons.map((c) => (
        <div key={c.id} className="lf-coupon">
          <span className="lf-face">{c.face}</span>
          <span className="lf-t">
            <b>{c.name}</b>
            <small>{c.rule}</small>
          </span>
          {c.status === 'issued' ? (
            <button className="lf-claim" disabled={busy === c.id} onClick={() => claim(c.id)}>
              <Gift size={14} />
              领取
            </button>
          ) : (
            <em>已领</em>
          )}
        </div>
      ))}
    </div>
  );
}
