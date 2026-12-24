import { Bike, ChevronRight, Clock, Heart, MapPin, Minus, Phone, Plus, Store as StoreIcon, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { useShopLive } from '../../../lib/shop-live';
import {
  bestCoupon,
  COMMUNITY_POST,
  claimCoupon,
  getPosts,
  getShop,
  getStoreTalk,
  type Mode,
  md,
  type Product,
  placeOrder,
  type StoreBooking,
  type StoreCoupon,
  type StoreTalk,
  yuan,
} from '../api';
import { BookingCard } from './BookingCard';
import { BASE } from './Home';
import { Stars } from './Order';
import { when } from './Orders';
import { PostCard, useSeen } from './Posts';

/** 每种最多 99 件、备注 60 字（docs/rules/shop.md「下单」，中台也校验） */
const QTY_MAX = 99;
const NOTE_MAX = 60;
/** 「社区 → 附近」的店铺页（A 的附近商圈，D-118） */
const NEARBY = '/s/community/shop';

/** 店还没回来：店头卡（店图标、店名、营业时间、地址、电话）+ 两个商品分类（分类名、几行商品：名字、价格、加号） */
function StoreSkeleton() {
  return (
    <Skeleton>
      <div className="sh-head">
        <Sk w={52} h={52} r={17} />
        <div>
          <Sk w="66%" h={19} r={6} style={{ margin: '3px 0' }} />
          <Sk w="38%" h={13} r={5} style={{ margin: '2px 0' }} />
          <Sk w="60%" h={13} r={5} style={{ margin: '2px 0' }} />
        </div>
        <Sk w={24} h={24} r={8} />
      </div>
      {[
        ['22%', '16%', '30%'],
        ['26%', '20%'],
      ].map((names, k) => (
        <section key={names.length}>
          <Sk w={k ? 40 : 32} h={15} r={5} className="sh-sk-cat" />
          <div className="sh-goods">
            {names.map((w) => (
              <div key={w} className="sh-good">
                <span className="sh-good-tx">
                  <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
                  <Sk w={44} h={17} r={6} style={{ margin: '3px 0' }} />
                </span>
                <Sk w={32} h={32} r="50%" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </Skeleton>
  );
}

/**
 * 店里：能领的券、商品按分类列出，加减数量；选好了从底下拉出确认面板，选到店自提还是送货上门，提交。
 * 领了的券下单时自动用省钱最多的一张（D-219），底栏和确认面板上先算好显示。
 * 「社区里的帖子」：店家在邻里社区发的、居民提到这家店的（D-220），点进邻里社区的帖子页。
 * 门店开了排号、预约（D-222）：取号、看前面几位，约哪天几点（BookingCard）。
 * 评价两处合起来（D-224）：周边好店线上下单的、「社区 → 附近」到店买单的，标来源；这家店在附近有店铺页就给个入口。
 */
export default function StorePage() {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const [shop, reload, error] = useLoad(() => getShop(id), [id]);
  useShopLive(reload);
  const [booking, setBooking] = useState<StoreBooking>();
  const [posts] = useLoad(() => getPosts(id), [id]);
  const [talk, , talkError] = useLoad(() => getStoreTalk(id), [id]);
  useSeen(posts);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [confirm, setConfirm] = useState(false);
  const requested = Number(params.get('product') ?? 0);
  const wantBuy = params.get('buy') === '1';
  const applied = useRef(0);

  // 社区优选商品详情点「立即购买」带 product=..&buy=1 进来：选中这一件，并直接打开确认面板。
  useEffect(() => {
    if (!shop || !requested || applied.current === requested) return;
    if (!shop.items.some((p) => p.id === requested)) return;
    applied.current = requested;
    setCart((c) => ({ ...c, [requested]: Math.max(1, c[requested] ?? 1) }));
    if (wantBuy && shop.open_now) setConfirm(true);
    const next = new URLSearchParams(params);
    next.delete('product');
    next.delete('buy');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [shop, requested, wantBuy, params, setParams]);

  const groups = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of shop?.items ?? []) m.set(p.category || '商品', [...(m.get(p.category || '商品') ?? []), p]);
    return [...m.entries()];
  }, [shop]);
  const chosen = (shop?.items ?? []).filter((p) => cart[p.id]);
  const count = chosen.reduce((n, p) => n + cart[p.id], 0);
  const total = chosen.reduce((n, p) => n + cart[p.id] * p.price_fen, 0);
  const deal = bestCoupon(shop?.coupons ?? [], total);
  const add = (p: Product, d: number) =>
    setCart((c) => ({ ...c, [p.id]: Math.min(QTY_MAX, Math.max(0, (c[p.id] ?? 0) + d)) }));

  return (
    <div className="r-page sh-page">
      <NavBar title={shop?.name ?? '周边好店'} />
      <div className="r-scroll sh-store-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!shop && !error && <StoreSkeleton />}
        {shop && (
          <>
            <div className="sh-head">
              <Emoji e="🏪" size={28} tile={52} className="sh-shop-ic" />
              <div>
                <b>{shop.name}</b>
                <small>
                  <Clock size={13} />
                  {shop.hours || '营业时间没填'}
                  {!shop.open_now && <em>{shop.paused ? '暂停营业' : '休息中，现在下不了单'}</em>}
                </small>
                <small>
                  <MapPin size={13} />
                  {shop.address}
                </small>
              </div>
              {shop.phone && (
                <a className="sh-icon" href={`tel:${shop.phone}`} aria-label="打电话给商家">
                  <Phone size={20} strokeWidth={1.8} />
                </a>
              )}
            </div>
            {shop.nearby_shop_id && (
              <Link className="sh-live sh-near" to={`${NEARBY}/${shop.nearby_shop_id}`}>
                <span className="sh-live-no">
                  <Emoji e="💬" size={26} />
                </span>
                <span className="sh-live-tx">
                  <b>看大家说 · 到店买单</b>
                  <small>这家店在「社区 → 附近」的主页：邻居的评价，在店里用平台买单</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            )}
            {shop.coupons.length > 0 && <CouponStrip coupons={shop.coupons} onClaimed={reload} />}
            <BookingCard storeId={id} b={booking ?? shop.booking} openNow={shop.open_now} onChange={setBooking} />
            {posts && posts.length > 0 && (
              <section>
                <h2 className="sh-cat">店铺动态</h2>
                <div className="sh-posts row">
                  {posts.slice(0, 6).map((p) => (
                    <PostCard key={p.id} post={p} compact />
                  ))}
                </div>
              </section>
            )}
            {talk && talk.items.length > 0 && <Talk items={talk.items} />}
            {talkError && <div className="r-state">社区里的帖子没读出来：{talkError}</div>}
            {shop.items.length === 0 && <div className="r-state">店里还没上架商品</div>}
            {groups.map(([cat, items]) => (
              <section key={cat}>
                <h2 className="sh-cat">{cat}</h2>
                <div className="sh-goods">
                  {items.map((p) => (
                    <div key={p.id} className="sh-good">
                      {p.thumb && <img className="sh-good-pic" src={p.thumb} alt="" loading="lazy" />}
                      <span className="sh-good-tx">
                        <b>{p.name}</b>
                        <em>{yuan(p.price_fen)}</em>
                      </span>
                      <span className="sh-step">
                        {cart[p.id] ? (
                          <>
                            <button aria-label={`少一份${p.name}`} onClick={() => add(p, -1)}>
                              <Minus size={16} strokeWidth={2.4} />
                            </button>
                            <span>{cart[p.id]}</span>
                          </>
                        ) : null}
                        <button
                          className="add"
                          aria-label={`加一份${p.name}`}
                          disabled={!shop.open_now || cart[p.id] >= QTY_MAX}
                          onClick={() => add(p, 1)}
                        >
                          <Plus size={16} strokeWidth={2.4} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            <section>
              <h2 className="sh-cat">
                评价
                {shop.rating.avg !== null && (
                  <span className="sh-rating">
                    <Stars n={shop.rating.avg} size={13} />
                    {shop.rating.avg.toFixed(1)} · {shop.rating.count} 条
                  </span>
                )}
              </h2>
              {shop.reviews.length === 0 ? (
                <div className="r-state">还没有人评价，买过的可以在「我的订单」里评</div>
              ) : (
                <div className="sh-goods">
                  {shop.reviews.map((r) => (
                    <div key={`${r.source}-${r.id}`} className="sh-rv">
                      <div className="sh-rv-h">
                        <Stars n={r.stars} size={13} />
                        <small>{when(r.created_at)}</small>
                      </div>
                      {r.text && <p>{r.text}</p>}
                      {r.photos.length > 0 && (
                        <div className="sh-rv-pics">
                          {r.photos.slice(0, 3).map((p) => (
                            <img key={p.thumb} src={p.thumb} alt="评价配图" loading="lazy" />
                          ))}
                        </div>
                      )}
                      <small className="sh-rv-items">
                        <em className={`sh-rv-src ${r.source}`}>{r.source_name}</em>
                        {r.items.length > 0 && `买了 ${r.items.join('、')}`}
                      </small>
                      {r.reply && (
                        <p className="sh-reply">
                          <b>商家回复：</b>
                          {r.reply}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
      {count > 0 && (
        <div className="sh-bar">
          <span>
            <b>{yuan(total - deal.off)}</b>
            <small>
              共 {count} 件{deal.off > 0 && ` · 券已减 ${yuan(deal.off)}`}
            </small>
          </span>
          <Button onClick={() => setConfirm(true)}>选好了</Button>
        </div>
      )}
      {confirm && shop && (
        <Confirm
          storeId={shop.id}
          online={shop.pay_mode === 'online'}
          lines={chosen.map((p) => ({ p, qty: cart[p.id] }))}
          total={total}
          coupon={deal.coupon}
          off={deal.off}
          onClose={() => setConfirm(false)}
        />
      )}
    </div>
  );
}

function Confirm({
  storeId,
  online,
  lines,
  total,
  coupon,
  off,
  onClose,
}: {
  storeId: number;
  /** 门店开了线上付（D-235）：下单就要付钱，付了商家才接单 */
  online: boolean;
  lines: { p: Product; qty: number }[];
  total: number;
  /** 会自动用的券和减多少；没有能用的券是 null、0 */
  coupon: StoreCoupon | null;
  off: number;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>('pickup');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const submit = () => {
    setBusy(true);
    placeOrder(
      storeId,
      lines.map((x) => ({ product_id: x.p.id, qty: x.qty })),
      mode,
      note,
    ).then(
      (o) => navigate(`${BASE}/orders/${o.id}`, { replace: true, state: { placed: true } }),
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <>
      <button className="sh-dim" aria-label="关闭" onClick={onClose} />
      <div className="sh-sheet" role="dialog" aria-label="确认订单">
        <div className="sh-sheet-h">
          <b>确认订单</b>
          <button className="sh-icon" aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="sh-seg" role="tablist">
          <button className={mode === 'pickup' ? 'on' : ''} onClick={() => setMode('pickup')}>
            <StoreIcon size={17} />
            到店自提
          </button>
          <button className={mode === 'delivery' ? 'on' : ''} onClick={() => setMode('delivery')}>
            <Bike size={17} />
            送货上门
          </button>
        </div>
        <p className="sh-tip">
          {online
            ? '这家店下单就要付钱：付了商家才接单；取消会原路全额退回。'
            : mode === 'pickup'
              ? '商家备好了会告诉您，到店报取货号，取货时付款。'
              : '送到您绑定的房屋，送到时付款。商家只看到楼栋门牌和手机尾号。'}
        </p>
        <ul className="sh-lines">
          {lines.map(({ p, qty }) => (
            <li key={p.id}>
              <span>
                {p.name} × {qty}
              </span>
              <span>{yuan(p.price_fen * qty)}</span>
            </li>
          ))}
          {coupon && (
            <li className="sh-off">
              <span>优惠券 · {coupon.rule}</span>
              <span>−{yuan(off)}</span>
            </li>
          )}
          <li className="sum">
            <span>{coupon ? '实付' : '合计'}</span>
            <span>{yuan(total - off)}</span>
          </li>
        </ul>
        <input
          className="sh-note"
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder="备注（选填），如少放辣、放门口"
        />
        <Button block loading={busy} onClick={submit}>
          提交订单 · {yuan(total - off)}
        </Button>
      </div>
    </>
  );
}

/** 店铺页顶上的券：点「领取」领一张，领了的写「已领」，下单自动用 */
function Talk({ items }: { items: StoreTalk[] }) {
  const nav = useNavigate();
  return (
    <section>
      <h2 className="sh-cat">社区里的帖子</h2>
      <div className="sh-talk">
        {items.slice(0, 8).map((t) => (
          <button key={t.id} className="sh-talk-i" onClick={() => nav(`${COMMUNITY_POST}/${t.id}`)}>
            {t.cover && <img src={t.cover.url} alt="" loading="lazy" />}
            <b>{t.title}</b>
            <small>
              {t.author.store_id ? <em>商家</em> : t.author.nickname}
              <span>
                <Heart size={12} />
                {t.likes}
              </span>
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}

function CouponStrip({ coupons, onClaimed }: { coupons: StoreCoupon[]; onClaimed: () => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const toast = useToast();
  const claim = (c: StoreCoupon) => {
    setBusy(c.id);
    claimCoupon(c.id)
      .then(
        () => {
          toast('领到了，下单时自动用');
          onClaimed();
        },
        (e: Error) => toast(e.message, 'err'),
      )
      .finally(() => setBusy(null));
  };
  return (
    <section>
      <h2 className="sh-cat">领券</h2>
      <div className="sh-cps">
        {coupons.map((c) => {
          const label = c.mine === 'usable' ? '已领' : c.mine === 'used' ? '已用' : c.left === 0 ? '领完了' : '领取';
          return (
            <div key={c.id} className={`sh-cp${c.mine === 'none' ? '' : ' got'}`}>
              <span className="sh-cp-tx">
                <b>{c.rule}</b>
                <small>
                  {c.store === '全部门店' ? '各门店通用' : '本店专用'} · {md(c.end_on)}前有效
                </small>
              </span>
              <button disabled={c.mine !== 'none' || c.left === 0 || busy === c.id} onClick={() => claim(c)}>
                {label}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
