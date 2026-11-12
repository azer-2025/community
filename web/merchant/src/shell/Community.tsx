import { ChevronRight, Heart, MessageCircle, PenLine, Sparkles, Star } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getReviews, LOW_STARS, type ReviewItem, type ReviewSummary, replyReview } from '../api/shop';
import { buildCommunity, likes, type Note, type Thread } from './communityData';
import { useHome } from './home';
import { LargeTitle } from './Layout';
import { initial, tone, useToast } from './ui';

type Tab = 'notes' | 'reviews' | 'threads';
const TABS: [Tab, string][] = [
  ['reviews', '点评'],
  ['notes', '笔记'],
  ['threads', '讨论'],
];

type Filter = 'all' | 'low' | 'open';
const FILTERS: [Filter, string][] = [
  ['all', '全部'],
  ['low', '差评'],
  ['open', '没回复的差评'],
];

/**
 * 社区（和居民端同一个位置）：居民给店里的点评（真的，D-217：居民评完成的订单，店长回复，AI 店长可以拟回复）、
 * 社区里的笔记（小红书那样）、邻里讨论（论坛）。笔记和讨论居民端还在规划，内容是演示数据（communityData.ts）。
 */
export function Community() {
  const { me, shop, board, owner } = useHome();
  const [tab, setTab] = useState<Tab>('reviews');
  const [filter, setFilter] = useState<Filter>('all');
  const [reviews, setReviews] = useState<{ summary: ReviewSummary; items: ReviewItem[] } | null>(null);
  const [error, setError] = useState('');
  const tabs = useRef<HTMLDivElement>(null);
  const demo = useMemo(
    () =>
      board &&
      buildCommunity(
        me.merchant.id,
        me.merchant.category,
        shop,
        board.stats.top.map((t) => t.name),
      ),
    [board, me.merchant.id, me.merchant.category, shop],
  );

  useEffect(() => {
    setError('');
    const q = filter === 'all' ? {} : { stars_max: LOW_STARS, unreplied: filter === 'open' };
    getReviews(q).then(setReviews, (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [filter]);

  const replied = (r: ReviewItem) =>
    setReviews((v) => v && { ...v, items: v.items.map((x) => (x.id === r.id ? r : x)) });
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
        {tab !== 'reviews' && <p className="mc-note">演示数据：居民端社区的笔记、讨论还在规划，先看样子。</p>}
        {demo && tab === 'notes' && <Notes notes={demo.notes} />}
        {demo && tab === 'threads' && <Threads threads={demo.threads} />}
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

/** 笔记：两列瀑布流，文字封面（小红书的文字笔记） */
function Notes({ notes }: { notes: Note[] }) {
  const toast = useToast();
  return (
    <div className="mc-notes">
      {notes.map((n) => (
        <button key={n.id} className="mc-nt" onClick={() => toast('演示版：笔记详情还没做')}>
          <span className="mc-nt-cv dm-c" style={{ ...tone(n.tint), aspectRatio: `1 / ${n.ratio}` }}>
            {n.cover}
            {n.mine && <em>写了本店</em>}
          </span>
          <b>{n.title}</b>
          <span className="mc-nt-by">
            <i className="dm-c" style={tone(n.tint)}>
              {initial(n.who)}
            </i>
            <small>{n.who}</small>
            <span>
              <Heart size={13} />
              {likes(n.likes)}
            </span>
          </span>
        </button>
      ))}
    </div>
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

/** 点评：居民评的订单，店长回复；差评可以让 AI 店长拟回复（回首页对话），也可以自己写 */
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
        <ReviewRow key={r.id} r={r} owner={owner} onReplied={onReplied} />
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
    replyReview(r.id, text)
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
      <div className="mc-rv-tags">
        <span>{r.store}</span>
        <span>{r.items.join('、')}</span>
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

/** 讨论：邻里在聊什么，本店发的动态带「本店」 */
function Threads({ threads }: { threads: Thread[] }) {
  const toast = useToast();
  return (
    <>
      <button className="mc-post" onClick={() => toast('演示版：发动态还没接入')}>
        <PenLine size={17} />
        发一条店铺动态，周边居民都能看到
      </button>
      <div className="dm-group mc-ths">
        {threads.map((t) => (
          <button key={t.id} className="mc-th" onClick={() => toast('演示版：帖子详情还没做')}>
            <span className="mc-th-t">
              {t.official ? <em className="on">本店</em> : <em>{t.tag}</em>}
              <b>{t.title}</b>
            </span>
            <small>{t.body}</small>
            <span className="mc-th-m">
              {t.who} · {t.when}
              <span>
                <MessageCircle size={13} />
                {t.replies}
              </span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
