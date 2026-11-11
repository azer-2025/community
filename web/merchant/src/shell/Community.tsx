import { ChevronRight, Heart, MessageCircle, PenLine, Sparkles, Star } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { buildCommunity, likes, type Note, type Review, type Thread } from './communityData';
import { useHome } from './home';
import { LargeTitle } from './Layout';
import { initial, tone, useToast } from './ui';

type Tab = 'notes' | 'reviews' | 'threads';
const TABS: [Tab, string][] = [
  ['notes', '笔记'],
  ['reviews', '点评'],
  ['threads', '讨论'],
];

/**
 * 社区（和居民端同一个位置）：居民在社区里写的笔记（小红书那样）、给店里的点评（大众点评那样）、邻里讨论（论坛）。
 * 商户在这里看大家怎么说自己、回复点评、发店铺动态。居民端社区还在规划，内容是演示数据（communityData.ts）。
 */
export function Community() {
  const { me, shop, board } = useHome();
  const [tab, setTab] = useState<Tab>('notes');
  const tabs = useRef<HTMLDivElement>(null);
  const data = useMemo(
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
  const pending = data?.reviews.filter((r) => r.stars <= 2 && !r.reply).length ?? 0;
  const go = (t: Tab) => {
    setTab(t);
    tabs.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="社区" />
        {!data ? (
          <i className="sk mc-score-sk" />
        ) : (
          <div className="mc-score">
            <div className="mc-score-h">
              <b>{data.score.toFixed(1)}</b>
              <span>
                <Stars n={data.score} size={15} />
                <small>
                  {data.count} 条点评 · 好评 {data.good}%
                </small>
              </span>
            </div>
            <div className="mc-score-subs">
              {data.subs.map(([k, v]) => (
                <span key={k}>
                  {k} <b>{v.toFixed(1)}</b>
                </span>
              ))}
            </div>
            <div className="mc-score-tags">
              {data.tags.map(([k, n]) => (
                <span key={k}>
                  {k} {n}
                </span>
              ))}
            </div>
            {pending > 0 && (
              <button className="mc-score-todo" onClick={() => go('reviews')}>
                <span className="dm-dot" />
                {pending} 条差评还没回复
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
        <p className="mc-note">演示数据：居民端社区（笔记、点评、讨论）还在规划，先看样子。</p>

        {data && tab === 'notes' && <Notes notes={data.notes} />}
        {data && tab === 'reviews' && <Reviews reviews={data.reviews} />}
        {data && tab === 'threads' && <Threads threads={data.threads} />}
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

/** 点评：差评没回复的排最前，可以让 AI 店长拟回复 */
function Reviews({ reviews }: { reviews: Review[] }) {
  const nav = useNavigate();
  const toast = useToast();
  return (
    <div className="dm-group mc-rvs">
      {reviews.map((r) => (
        <div key={r.id} className="mc-rv">
          <div className="mc-rv-h">
            <i>{initial(r.who)}</i>
            <span>
              <b>{r.who}</b>
              <Stars n={r.stars} size={12} />
            </span>
            <small>{r.when}</small>
          </div>
          <p>{r.text}</p>
          {r.tags.length > 0 && (
            <div className="mc-rv-tags">
              {r.tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
          {r.reply ? (
            <div className="mc-rv-reply">
              <b>商家回复：</b>
              {r.reply}
            </div>
          ) : (
            r.stars <= 2 && (
              <div className="mc-rv-act">
                <button
                  className="dm-btn dm-btn-s"
                  onClick={() => nav('/', { state: { say: '有差评吗，帮我回一下' } })}
                >
                  <Sparkles size={15} />
                  AI 帮我回
                </button>
                <button className="dm-btn dm-btn-s dm-btn-l" onClick={() => toast('演示版：回复点评还没接入')}>
                  自己回复
                </button>
              </div>
            )
          )}
        </div>
      ))}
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
