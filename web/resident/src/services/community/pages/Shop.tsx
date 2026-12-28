import { ChevronLeft, ChevronRight, Clock, MapPin, PenLine, Phone, ShoppingBag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppleChipGroup, Button, Emoji, ErrorState, Sk, Skeleton, SkText, useToast } from '../../../components';
import { yuan } from '../../../pay/api';
import { ago, distance, getShop, getSummary, listReviews, type Review, SHOPS, type Shop as ShopT } from '../api';
import { ROOT } from '../Hub';
import { Avatar, Stars } from '../ui';

/** 店铺主页（照大众点评）：照片、评分人均、地址电话营业时间、优惠、「大家说」、消费后评价；底下写评价、买单。
 * 入驻门店（D-224）：评分算上周边好店线上下单的评价，评价下面有商家回复，底下多一个「在线下单」去周边好店的店铺页。 */
export default function Shop() {
  const id = Number(useParams().id);
  const [shop, setShop] = useState<ShopT>();
  const [error, setError] = useState('');
  const [solid, setSolid] = useState(false);
  const nav = useNavigate();
  const load = () => {
    setError('');
    getShop(id).then(setShop, (e: Error) => setError(e.message));
  };
  useEffect(load, [id]);
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? nav(-1) : nav(`${ROOT}/`));
  return (
    <div className="r-page cm-shoppage">
      <header className={`cm-dnav float${solid ? ' solid' : ''}`}>
        <button aria-label="返回" onClick={back}>
          <ChevronLeft size={26} strokeWidth={2} />
        </button>
        {shop && <b>{shop.name}</b>}
      </header>
      {error && <ErrorState message={error} onRetry={load} />}
      {!shop && !error && <ShopSkeleton />}
      {shop && <Body shop={shop} onScrolled={setSolid} />}
    </div>
  );
}

function Body({ shop, onScrolled }: { shop: ShopT; onScrolled: (past: boolean) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [onlyPics, setOnlyPics] = useState(false);
  const [reviews, setReviews] = useState<Review[]>();
  const [summary, setSummary] = useState(shop.summary);
  const [summaryState, setSummaryState] = useState<'idle' | 'loading' | 'none'>(shop.summary ? 'idle' : 'loading');
  const [at, setAt] = useState(0);
  const [viewer, setViewer] = useState<string>();

  useEffect(() => {
    setReviews(undefined);
    listReviews(shop.id, onlyPics).then(setReviews, (e: Error) => toast(e.message, 'err'));
  }, [shop.id, onlyPics, toast]);
  useEffect(() => {
    if (shop.summary || shop.reviews < 3) {
      setSummaryState(shop.summary ? 'idle' : 'none');
      return;
    }
    getSummary(shop.id).then(
      (r) => {
        setSummary(r.items);
        setSummaryState(r.items.length ? 'idle' : 'none');
      },
      () => setSummaryState('none'),
    );
  }, [shop]);

  return (
    <>
      <div className="r-scroll cm-shopscroll" onScroll={(e) => onScrolled(e.currentTarget.scrollTop > 200)}>
        <div className="cm-hero">
          {shop.photos.length ? (
            <div
              className="cm-gal-track"
              onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
            >
              {shop.photos.map((u, i) => (
                <div key={u} className="cm-gal-item">
                  <img src={u} alt={`${shop.name} 第 ${i + 1} 张`} />
                </div>
              ))}
            </div>
          ) : (
            <div className="cm-hero-empty">
              <Emoji e="🏪" size={56} />
            </div>
          )}
          {shop.photos.length > 1 && (
            <span className="cm-gal-n">
              {at + 1}/{shop.photos.length}
            </span>
          )}
        </div>
        <section className="cm-shophead">
          <h1>
            {shop.name}
            {shop.joined && <em>平台入驻</em>}
          </h1>
          <div className="cm-shop-rate big">
            {shop.rating !== null ? (
              <>
                <Stars value={shop.rating} size={15} />
                <b>{shop.rating.toFixed(1)}</b>
                <span>{shop.reviews} 条评价</span>
              </>
            ) : (
              <span>还没有评价</span>
            )}
            {shop.avg_fen > 0 && <span>人均 ¥{yuan(shop.avg_fen)}</span>}
          </div>
          <div className="cm-tags">
            <span className="cat">{shop.sub || shop.category_name}</span>
            {shop.tags.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
          {shop.intro && <p className="cm-intro">{shop.intro}</p>}
        </section>
        <section className="cm-info">
          <div>
            <MapPin size={17} />
            <span>
              <b>{shop.address}</b>
              <small>
                {shop.landmark} · 离小区大门 {distance(shop.distance_m)}
              </small>
            </span>
            <a
              href={`https://uri.amap.com/search?keyword=${encodeURIComponent(shop.name + shop.address)}`}
              target="_blank"
              rel="noreferrer"
            >
              导航
            </a>
          </div>
          <div>
            <Clock size={17} />
            <span>
              <b>{shop.hours}</b>
              <small>营业时间</small>
            </span>
            {shop.phone && (
              <a href={`tel:${shop.phone}`} aria-label="打电话">
                <Phone size={16} />
              </a>
            )}
          </div>
        </section>
        {shop.deal && (
          <section className="cm-dealcard">
            <em>惠</em>
            <div>
              <b>{shop.deal}</b>
              <small>用平台买单时告诉店员，店里给你优惠</small>
            </div>
          </section>
        )}
        {(summaryState !== 'none' || summary?.length) && (
          <section className="cm-says">
            <h2>
              <Emoji e="✨" size={17} />
              大家说
              <small>AI 总结自 {shop.reviews} 条评价</small>
            </h2>
            {summaryState === 'loading' ? (
              <div className="cm-says-list">
                {[64, 80, 56].map((w) => (
                  <i key={w} className="sk" style={{ width: w }} />
                ))}
              </div>
            ) : (
              <div className="cm-says-list">
                {summary?.map((s) => (
                  <span key={s.text}>
                    {s.text}
                    <b>{s.count}</b>
                  </span>
                ))}
              </div>
            )}
          </section>
        )}
        <section className="cm-reviews">
          <header>
            <h2>评价</h2>
            <AppleChipGroup
              ariaLabel="评价筛选"
              variant="track"
              options={[
                { value: 'all', label: `全部 ${shop.reviews - shop.online_reviews}` },
                { value: 'pics', label: `有图 ${shop.photo_reviews}` },
              ]}
              value={onlyPics ? 'pics' : 'all'}
              onChange={(v) => setOnlyPics(v === 'pics')}
            />
          </header>
          <p className="cm-tip small">都是在店里用平台买过单的邻居写的。</p>
          {shop.store_id && shop.online_reviews > 0 && (
            <button className="cm-online-rv" onClick={() => nav(`${SHOPS}/store/${shop.store_id}`)}>
              评分还算上了 {shop.online_reviews} 条在周边好店线上下单的评价，去看看
              <ChevronRight size={15} />
            </button>
          )}
          {!reviews && <ReviewsSkeleton />}
          {reviews?.length === 0 && <p className="cm-empty small">还没有评价</p>}
          {reviews?.map((r) => (
            <article key={r.id} className="cm-review">
              <header>
                <Avatar person={r.author} size={34} />
                <div>
                  <b>{r.author.nickname}</b>
                  <small>{r.author.where}</small>
                </div>
                <time>{ago(r.created_at)}</time>
              </header>
              <div className="cm-review-rate">
                <Stars value={r.rating} />
                <span className="cm-paid">
                  消费后评价 · {Number(r.paid_on.slice(5, 7))} 月 {Number(r.paid_on.slice(8, 10))} 日消费
                </span>
              </div>
              <p>{r.body}</p>
              {r.photos.length > 0 && (
                <div className={`cm-review-pics n${Math.min(r.photos.length, 3)}`}>
                  {r.photos.map((p) => (
                    <button key={p.thumb} onClick={() => setViewer(p.url)}>
                      <img src={p.thumb} alt="评价配图" loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
              {r.reply && (
                <p className="cm-review-reply">
                  <b>商家回复：</b>
                  {r.reply}
                </p>
              )}
            </article>
          ))}
        </section>
      </div>
      <footer className="cm-shopbar">
        <button
          className="cm-write"
          onClick={() =>
            shop.can_review_order
              ? nav(`${ROOT}/review/${shop.can_review_order}`)
              : toast('在这家店用平台买过单才能写评价，先点「买单」吧')
          }
        >
          <PenLine size={19} />
          <span>写评价</span>
        </button>
        {shop.store_id && (
          <button className="cm-write" onClick={() => nav(`${SHOPS}/store/${shop.store_id}`)}>
            <ShoppingBag size={19} />
            <span>在线下单</span>
          </button>
        )}
        <Button className="cm-paybtn" onClick={() => nav(`${ROOT}/shop/${shop.id}/pay`)}>
          买单
        </Button>
      </footer>
      {viewer && (
        <button className="cm-viewer" onClick={() => setViewer(undefined)} aria-label="关闭大图">
          <img src={viewer} alt="评价配图大图" />
        </button>
      )}
    </>
  );
}

/** 店铺页的骨架：顶上大图、白底店头（店名、星级人均、标签、两行简介）、地址和营业时间两行（右边导航、电话按钮）、
 * 评价卡（标题 + 分段、一行说明、两条评价）；底栏写评价、买单先占位 */
function ShopSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll cm-shopscroll">
        <Sk w="100%" h={280} r={0} className="cm-img-sk" />
        <section className="cm-shophead">
          <Sk w="52%" h={21} style={{ margin: '4px 0' }} />
          <div className="cm-shop-rate big">
            <Sk w={170} h={15} style={{ margin: '3px 0' }} />
          </div>
          <div className="cm-tags">
            <Sk w={52} h={20} r={5} />
            <Sk w={60} h={20} r={5} />
            <Sk w={48} h={20} r={5} />
          </div>
          <SkText widths={['94%', '60%']} size={13} gap={10} style={{ marginTop: 15 }} />
        </section>
        <section className="cm-info">
          {[0, 1].map((i) => (
            <div key={i}>
              <Sk w={17} h={17} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <Sk w={i ? '40%' : '66%'} h={15} style={{ margin: '3px 0' }} />
                <Sk w={i ? '22%' : '50%'} h={11} style={{ margin: '3px 0' }} />
              </span>
              <Sk w={i ? 36 : 52} h={32} />
            </div>
          ))}
        </section>
        <section className="cm-reviews">
          <header>
            <h2>评价</h2>
            <Sk w={130} h={32} r={9} />
          </header>
          <ReviewBlocks />
        </section>
      </Skeleton>
      <footer className="cm-shopbar">
        <Sk w={44} h={36} r={8} />
        <Sk w="100%" h={44} style={{ flex: 1 }} />
      </footer>
    </>
  );
}

/** 评价列表的骨架：头像昵称楼栋、时间，星级和「消费后评价」，两行正文 */
function ReviewBlocks() {
  return (
    <>
      {[0, 1].map((i) => (
        <div key={i} className="cm-review">
          <header>
            <Sk w={34} h={34} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Sk w={70} h={13} />
              <Sk w={60} h={11} />
            </div>
            <Sk w={40} h={11} />
          </header>
          <div className="cm-review-rate">
            <Sk w={70} h={13} />
            <Sk w={130} h={16} r={4} />
          </div>
          <SkText widths={['96%', i ? '44%' : '70%']} size={14} gap={10} style={{ marginTop: 10 }} />
        </div>
      ))}
    </>
  );
}

function ReviewsSkeleton() {
  return (
    <Skeleton>
      <ReviewBlocks />
    </Skeleton>
  );
}
