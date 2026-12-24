import { ChevronRight, Heart, MessageCircle, PenLine, Sparkles, Star } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import {
  COMMUNITY_CHANGED,
  type CommunityCard,
  type CommunityMeta,
  getCommunityMeta,
  getCommunityPosts,
  type Who,
} from '../api/community';
import { getReviews, LOW_STARS, type ReviewItem, type ReviewSummary, replyReview } from '../api/shop';
import { useShopLive } from '../api/shopLive';
import { Avatar, ago, shortStore } from './communityUi';
import { useHome } from './home';
import { LargeTitle } from './Layout';
import { initial, useToast } from './ui';

type Tab = 'reviews' | 'notes' | 'posts';
const TABS: [Tab, string][] = [
  ['reviews', '点评'],
  ['notes', '笔记'],
  ['posts', '动态'],
];
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

type Filter = 'all' | 'low' | 'open';
const FILTERS: [Filter, string][] = [
  ['all', '全部'],
  ['low', '差评'],
  ['open', '没回复的差评'],
];

/**
 * 社区（和居民端同一个位置）：居民给店里的点评（D-217：居民评完成的订单，店长回复，AI 店长可以拟回复）、
 * 笔记（居民在邻里社区发帖时提到本店的，两列瀑布流）、动态（本店以门店身份发在邻里社区的帖子，D-220）。
 * 笔记、动态点进去看全文和评论，以门店身份回复；居民的评论还没回的标「待回复」，标签上带数。
 */
export function Community() {
  const { owner } = useHome();
  const [tab, setTab] = useState<Tab>('reviews');
  const [filter, setFilter] = useState<Filter>('all');
  const [reviews, setReviews] = useState<{ summary: ReviewSummary; items: ReviewItem[] } | null>(null);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<CommunityMeta | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const load = () => getCommunityMeta().then(setMeta, () => setMeta(null));
    load();
    window.addEventListener(COMMUNITY_CHANGED, load);
    return () => window.removeEventListener(COMMUNITY_CHANGED, load);
  }, []);
  const badge: Record<Tab, number> = {
    reviews: reviews?.summary.low_unreplied ?? 0,
    notes: meta?.counts.waiting.resident ?? 0,
    posts: meta?.counts.waiting.store ?? 0,
  };

  const loadReviews = useCallback(() => {
    setError('');
    const q = filter === 'all' ? {} : { stars_max: LOW_STARS, unreplied: filter === 'open' };
    getReviews(q).then(setReviews, (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [filter]);
  useEffect(loadReviews, [loadReviews]);
  useShopLive(loadReviews);

  const replied = (r: ReviewItem) =>
    setReviews((v) => v && { ...v, items: v.items.map((x) => (x.id === r.id && x.source === r.source ? r : x)) });
  const sum = reviews?.summary;

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="社区" />
        {!sum ? (
          error ? (
            <div className="dm-banner">点评没读出来：{error}</div>
          ) : (
            <i className="sk mc-score-sk" />
          )
        ) : (
          <div className="mc-score">
            <div className="mc-score-h">
              <b>{sum.avg === null ? '—' : sum.avg.toFixed(1)}</b>
              <span>
                <Stars n={sum.avg ?? 0} size={15} />
                <small>
                  最近 {sum.days} 天 {sum.count} 条点评 · 差评 {sum.low} 条
                </small>
              </span>
            </div>
            {sum.low_unreplied > 0 && (
              <button
                className="mc-score-todo"
                onClick={() => {
                  setTab('reviews');
                  setFilter('open');
                  tabs.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              >
                <span className="dm-dot" />
                {sum.low_unreplied} 条差评还没回复
                <ChevronRight size={16} />
              </button>
            )}
          </div>
        )}

        <div className="dm-seg mc-cseg" ref={tabs}>
          {TABS.map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
              {badge[k] > 0 && <i className="mc-cbadge">{badge[k]}</i>}
            </button>
          ))}
        </div>

        {tab === 'reviews' && (
          <>
            <div className="dm-chips mc-stores">
              {FILTERS.map(([k, label]) => (
                <button key={k} className={`dm-chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
            {error && sum && <div className="dm-banner">点评没读出来：{error}</div>}
            {reviews && reviews.items.length === 0 && (
              <div className="dm-empty">{filter === 'open' ? '差评都回复过了' : '最近还没有居民点评'}</div>
            )}
            {reviews && <Reviews reviews={reviews.items} owner={owner} onReplied={replied} />}
          </>
        )}
        {tab === 'notes' && <Notes />}
        {tab === 'posts' && <Posts perDay={meta?.limits.per_day} />}
      </div>
    </div>
  );
}

function Stars({ n, size }: { n: number; size: number }) {
  return (
    <span className="mc-stars" role="img" aria-label={`${n} 星`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} className={i <= Math.round(n) ? 'on' : ''} />
      ))}
    </span>
  );
}

/** 一栏帖子：第一页、再看 20 条、出错重试；社区帖子有变化（发了、删了、回复了）重新拉 */
function usePosts(who: Who) {
  const [items, setItems] = useState<CommunityCard[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useCallback(() => {
    setError('');
    getCommunityPosts(who).then(
      (r) => {
        setItems(r.items);
        setNext(r.next);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, [who]);
  useEffect(() => {
    first();
    window.addEventListener(COMMUNITY_CHANGED, first);
    return () => window.removeEventListener(COMMUNITY_CHANGED, first);
  }, [first]);
  const more = () => {
    if (next === null) return;
    setBusy(true);
    getCommunityPosts(who, next)
      .then(
        (r) => {
          setItems((list) => [...(list ?? []), ...r.items]);
          setNext(r.next);
        },
        (e: unknown) => setError(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return { items, next, error, busy, more, retry: first };
}

function MoreOrError({ p }: { p: ReturnType<typeof usePosts> }) {
  if (p.error)
    return (
      <div className="dm-banner">
        没读出来：{p.error}
        <button className="dm-link" onClick={p.retry}>
          重试
        </button>
      </div>
    );
  if (p.next === null) return null;
  return (
    <button className="dm-btn dm-btn-l mc-cmore" disabled={p.busy} onClick={p.more}>
      {p.busy ? '正在读…' : '再看 20 条'}
    </button>
  );
}

/** 笔记：居民发帖时提到本店的（邻里社区的帖子），两列瀑布流 */
function Notes() {
  const nav = useNavigate();
  const p = usePosts('resident');
  return (
    <>
      {p.items?.length === 0 && (
        <div className="dm-empty">还没有居民在帖子里提到本店。居民在邻里社区发帖时可以选「提到的店」。</div>
      )}
      {!p.items && !p.error && <i className="sk mc-score-sk" />}
      <div className="mc-notes">
        {p.items?.map((n) => (
          <button key={n.id} className="mc-nt" onClick={() => nav(`/community-post?id=${n.id}`)}>
            <span
              className="mc-nt-cv mc-nt-img"
              style={{ aspectRatio: n.cover ? `${n.cover.w} / ${Math.min(n.cover.h, n.cover.w * 1.34)}` : '3 / 4' }}
            >
              {n.cover && <img src={n.cover.url} alt="" loading="lazy" />}
              {n.waiting && <em className="wait">待回复</em>}
            </span>
            <b>{n.title}</b>
            <span className="mc-nt-by">
              <Avatar a={n.author} size={18} />
              <small>{n.author.nickname}</small>
              <span>
                <Heart size={13} />
                {n.likes}
              </span>
            </span>
          </button>
        ))}
      </div>
      <MoreOrError p={p} />
    </>
  );
}

/** 「2026-11-12T08:30:00+08:00」→「今天 08:30」「昨天」「11月3日」 */
function when(at: string): string {
  const d = new Date(at);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return `今天 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days === 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 点评：居民评的订单（线上下单、到店买单两处，D-224），店长回复；差评可以让 AI 店长拟回复（回首页对话），也可以自己写 */
function Reviews({
  reviews,
  owner,
  onReplied,
}: {
  reviews: ReviewItem[];
  owner: boolean;
  onReplied: (r: ReviewItem) => void;
}) {
  return (
    <div className="dm-group mc-rvs">
      {reviews.map((r) => (
        <ReviewRow key={`${r.source}-${r.id}`} r={r} owner={owner} onReplied={onReplied} />
      ))}
    </div>
  );
}

function ReviewRow({ r, owner, onReplied }: { r: ReviewItem; owner: boolean; onReplied: (r: ReviewItem) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = () => {
    if (text === null || !text.trim()) return;
    setBusy(true);
    replyReview(r, text)
      .then(
        (x) => {
          onReplied(x);
          setText(null);
          toast('已回复，居民看得到了');
        },
        (e: unknown) => toast(e instanceof ApiError ? e.message : String(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="mc-rv">
      <div className="mc-rv-h">
        <i>{initial(r.who)}</i>
        <span>
          <b>{r.who}</b>
          <Stars n={r.stars} size={12} />
        </span>
        <small>{when(r.created_at)}</small>
      </div>
      <p>{r.text || '（只打了分，没写字）'}</p>
      {r.photos.length > 0 && (
        <div className="mc-rv-pics">
          {r.photos.map((p) => (
            <a key={p.thumb} href={p.url} target="_blank" rel="noreferrer">
              <img src={p.thumb} alt="评价配图" loading="lazy" />
            </a>
          ))}
        </div>
      )}
      <div className="mc-rv-tags">
        <span className={`mc-rv-src ${r.source}`}>{r.source_name}</span>
        <span>{r.store}</span>
        <span>{r.items.length > 0 ? r.items.join('、') : r.order_no}</span>
      </div>
      {r.reply ? (
        <div className="mc-rv-reply">
          <b>商家回复：</b>
          {r.reply}
        </div>
      ) : text !== null ? (
        <div className="mc-rv-edit">
          <textarea
            className="mk-edit"
            rows={3}
            value={text}
            maxLength={300}
            placeholder="写给居民的回复"
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mc-rv-act">
            <button className="dm-btn dm-btn-s" disabled={busy || !text.trim()} onClick={submit}>
              {busy ? '正在发…' : '确认回复'}
            </button>
            <button className="dm-btn dm-btn-s dm-btn-l" onClick={() => setText(null)}>
              取消
            </button>
          </div>
        </div>
      ) : (
        owner && (
          <div className="mc-rv-act">
            {r.draft && <span className="mc-rv-draft">AI 拟好了一版</span>}
            <button
              className="dm-btn dm-btn-s"
              onClick={() =>
                nav('/', { state: { say: `帮我回一下${r.who}${r.stars} 星那条评价：「${r.text || '只打了分'}」` } })
              }
            >
              <Sparkles size={15} />
              AI 帮我回
            </button>
            <button className="dm-btn dm-btn-s dm-btn-l" onClick={() => setText(r.draft)}>
              {r.draft ? '看 AI 拟的' : '自己回复'}
            </button>
          </div>
        )
      )}
    </div>
  );
}

/** 动态：本店以门店身份发在邻里社区的帖子；居民在帖子流里看到，标「商家」 */
function Posts({ perDay }: { perDay?: number }) {
  const nav = useNavigate();
  const p = usePosts('store');
  return (
    <>
      <button className="mc-post" onClick={() => nav('/community-new')}>
        <PenLine size={17} />
        发一条店铺动态，周边居民都能看到
      </button>
      {perDay && (
        <p className="mc-note">
          发在邻里社区的「帖子」里，和居民的帖子一起排，标「商家」；每家门店每天最多 {perDay} 条。
        </p>
      )}
      {!p.items && !p.error && <i className="sk mc-score-sk" />}
      {p.items?.length === 0 && <div className="dm-empty">还没发过动态</div>}
      {p.items && p.items.length > 0 && (
        <div className="dm-group mc-ths">
          {p.items.map((t) => (
            <button key={t.id} className="mc-th mc-th-img" onClick={() => nav(`/community-post?id=${t.id}`)}>
              <span className="mc-th-x">
                <span className="mc-th-t">
                  {t.waiting && <em className="wait">待回复</em>}
                  {t.hidden && <em>已隐藏</em>}
                  <b>{t.title}</b>
                </span>
                <small>{t.hidden_name || t.excerpt}</small>
                <span className="mc-th-m">
                  {shortStore(t.store.name)} · {ago(t.created_at)}
                  <span>
                    <Heart size={13} />
                    {t.likes}
                    <MessageCircle size={13} />
                    {t.comments}
                  </span>
                </span>
              </span>
              {t.cover && <img src={t.cover.url} alt="" loading="lazy" />}
            </button>
          ))}
        </div>
      )}
      <MoreOrError p={p} />
    </>
  );
}
