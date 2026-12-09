import './sq-ui.css';
import { HandHeart, MapPin, Plus, Search, UserRound } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, Sk, Skeleton, SkText } from '../../components';
import { yuan } from '../../pay/api';
import {
  type Card,
  distance,
  getMeta,
  getNearbyMeta,
  listPosts,
  listShops,
  type Meta,
  type NearbyMeta,
  react,
  type ShopCard,
} from './api';
import { HelpPane, HelpPaneSkeleton } from './opc/Needs';
import { ProsPane } from './opc/Pane';
import { TrainPane } from './opc/Train';
import { Chips, coverRatio, Masonry, NoteCard, Stars, useEndReached, usePaged } from './ui';

export const ROOT = '/s/community';
const TABS = [
  ['notes', '帖子'],
  ['help', '找人帮忙'],
  ['pros', '接单赚钱'],
  ['train', '技能培训'],
  ['nearby', '附近'],
] as const;
export type Tab = (typeof TABS)[number][0];
const ALL: readonly Tab[] = TABS.map(([k]) => k);

/**
 * 社区入口（D-118、D-140、D-141、D-144）：帖子（照小红书，双列瀑布流）、找人帮忙（需求广场）、接单赚钱（社区手艺人）、技能培训（接单培训课）、附近（照大众点评）。
 * 独立页 /s/community/ 五个都摆；演示页底部菜单拆成两格：「社区」只摆帖子、附近，「OPC」只摆找人帮忙、接单赚钱、技能培训（tabs 传进来）。
 * 几栏左右滑切换（原生横向滚动 + 吸附，跟手），标签下面的横条跟着滑。每栏自己上下滚，切回来位置还在。
 * banner：放在帖子栏最上面的东西（演示页传物业通知进来）。bottomGap：底下有标签栏时留出空间。
 */
export function Hub({
  title,
  banner,
  bottomGap = 0,
  tabs = ALL,
}: {
  title?: ReactNode;
  banner?: ReactNode;
  bottomGap?: number;
  tabs?: readonly Tab[];
}) {
  const shown = TABS.filter(([k]) => tabs.includes(k));
  /** 每种组合各记各的上次停在哪一栏，社区页和 OPC 页互不影响 */
  const lastKey = `hys-community-tab:${tabs.join(',')}`;
  const [tab, setTab] = useState<Tab>(() => {
    const last = sessionStorage.getItem(lastKey);
    return shown.find(([k]) => k === last)?.[0] ?? shown[0][0];
  });
  const [meta, setMeta] = useState<Meta>();
  const [nmeta, setNmeta] = useState<NearbyMeta>();
  const [error, setError] = useState('');
  const track = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const nav = useNavigate();

  const load = useCallback(() => {
    setError('');
    Promise.all([getMeta(), getNearbyMeta()]).then(
      ([m, n]) => {
        setMeta(m);
        setNmeta(n);
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  // 打开时停在上次看的那一栏（不带动画）
  const initial = useRef(shown.findIndex(([k]) => k === tab));
  useEffect(() => {
    const el = track.current;
    if (el) el.scrollLeft = initial.current * el.clientWidth;
  }, []);

  const onScroll = () => {
    const el = track.current;
    if (!el || !bar.current) return;
    const p = el.scrollLeft / el.clientWidth; // 0～栏数-1，滑到一半就是 0.5
    bar.current.style.transform = `translateX(${p * 100}%)`;
    const k = shown[Math.round(p)][0];
    if (k !== tab) {
      setTab(k);
      sessionStorage.setItem(lastKey, k);
    }
  };
  const go = (k: Tab) => {
    const el = track.current;
    if (el) el.scrollTo({ left: shown.findIndex(([x]) => x === k) * el.clientWidth, behavior: 'smooth' });
  };

  const unread = meta?.me.unread ?? 0;
  return (
    <div className="cm-hub" style={{ '--gap-b': `${bottomGap}px`, '--tabs': shown.length } as React.CSSProperties}>
      <div className="sq-head">
        <div className="sq-head-row">
          <button type="button" className="sq-back" aria-label="返回" onClick={() => nav(-1)}>
            ‹
          </button>
          <div>
            <div className="sq-title">社区</div>
            <div className="sq-sub">附近的人和事</div>
          </div>
          <button type="button" className="sq-avatar" aria-label="我的社区" onClick={() => nav(`${ROOT}/me`)}>
            <UserRound size={18} strokeWidth={2} />
            {unread > 0 && <em>{unread > 9 ? '9+' : unread}</em>}
          </button>
        </div>
        <div className="sq-search">
          <Search size={16} />
          <input placeholder="搜闲置、找活动、找达人…" readOnly value="" />
          <button type="button" className="sq-search-btn" onClick={() => go('notes')}>
            AI 搜
          </button>
        </div>
      </div>
      {/* 三个模块入口（D-265 按 sq.html 重排） */}
      <div className="sq-entry-grid" style={{ paddingTop: 10 }}>
        {[
          ['\u{1F6CD}\u{FE0F}', '闲置出租', '好物转让 · 当面交易', 'items'],
          ['\u{1F3AA}', '社区活动', '邻里聚会 · 物业通知', 'events'],
          ['\u{1F6E0}\u{FE0F}', '邻居达人', '技能互助 · 上门服务', 'talents'],
        ].map(([icon, name, sub, path]) => (
          <button key={path} type="button" className="sq-entry" onClick={() => nav(`${ROOT}/${path}`)}>
            <span className="sq-entry-icon">{icon}</span>
            <div className="sq-entry-name">{name}</div>
            <div className="sq-entry-sub">{sub}</div>
          </button>
        ))}
      </div>
      <div className="sq-ai">
        <span style={{ fontSize: 20 }}>✨</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="sq-ai-title">AI 帮你一键发布</div>
          <div className="sq-chips" role="tablist">
            {shown.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={k === tab}
                className={k === tab ? 'sq-chip on' : 'sq-chip'}
                onClick={() => go(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="sq-ai-sub">说一句话，自动填好标题、价格</div>
        </div>
        <button type="button" className="sq-ai-btn" onClick={() => nav(ROOT + '/ai-draft')}>
          立即发布
        </button>
      </div>
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="cm-track" ref={track} onScroll={onScroll}>
          {shown.map(([k, label]) => (
            <section key={k} className="cm-pane" aria-label={label}>
              {k === 'notes' &&
                (meta ? (
                  <Notes meta={meta} banner={banner} />
                ) : (
                  <>
                    {banner}
                    <NotesSkeleton />
                  </>
                ))}
              {k === 'help' && (meta ? <HelpPane meta={meta} onAllPros={() => go('pros')} /> : <HelpPaneSkeleton />)}
              {k === 'pros' && <ProsPane />}
              {k === 'train' && <TrainPane />}
              {k === 'nearby' && (nmeta ? <Nearby meta={nmeta} /> : <NearbySkeleton />)}
            </section>
          ))}
        </div>
      )}
      {(tab === 'notes' || tab === 'help') && (
        <button
          className={`cm-fab${tab === 'help' ? ' help' : ''}`}
          onClick={() => nav(`${ROOT}/new?kind=${tab === 'help' ? 'help' : 'note'}`)}
        >
          {tab === 'help' ? <HandHeart size={20} /> : <Plus size={22} strokeWidth={2.4} />}
          <span>{tab === 'help' ? '发需求' : '发帖'}</span>
        </button>
      )}
    </div>
  );
}

function Notes({ meta, banner }: { meta: Meta; banner?: ReactNode }) {
  const [topic, setTopic] = useState('');
  const nav = useNavigate();
  const { items, setItems, next, error, first, more } = usePaged(
    (before) => listPosts({ kind: 'note', topic, before }),
    topic,
  );
  const end = useEndReached(more, next !== null);
  const like = async (c: Card) => {
    const on = !c.liked;
    setItems((l) => l?.map((x) => (x.id === c.id ? { ...x, liked: on, likes: x.likes + (on ? 1 : -1) } : x)));
    try {
      const r = await react(c.id, 'like', on);
      setItems((l) => l?.map((x) => (x.id === c.id ? { ...x, liked: r.liked, likes: r.likes } : x)));
    } catch {
      setItems((l) => l?.map((x) => (x.id === c.id ? c : x)));
    }
  };
  return (
    <>
      {banner}
      <Chips
        className="cm-topics"
        items={[['', '推荐'], ...(Object.entries(meta.topics) as [string, string][])]}
        value={topic}
        onChange={setTopic}
      />
      {error && !items && <ErrorState message={error} onRetry={first} />}
      {!items && !error && <MasonrySkeleton />}
      {items?.length === 0 && <p className="cm-empty">这个话题还没人发，来发第一条吧</p>}
      {items && items.length > 0 && (
        <div className="sq-list">
          {items.map((c) => (
            <div className="sq-card" key={c.id}>
              <button
                type="button"
                className="sq-card-main"
                onClick={() =>
                  nav(`${ROOT}/post/${c.id}`, { state: { kind: 'note', ratio: c.cover ? coverRatio(c) : 0 } })
                }
              >
                <div className="sq-thumb">
                  {c.cover ? <img src={c.cover.url} alt="" /> : '📝'}
                  <span className="sq-thumb-tag">{c.topic_name || '帖子'}</span>
                </div>
                <div className="sq-body" style={{ alignItems: 'flex-start', textAlign: 'left' }}>
                  <div className="sq-card-title">{c.title}</div>
                  <div className="sq-card-desc">
                    {c.topic_name}
                    {c.store?.name ? ` · ${c.store.name}` : ''}
                  </div>
                  <div className="sq-meta">
                    👤 {c.author.nickname} · ❤️ {c.likes} · 💬 {c.comments}
                  </div>
                </div>
              </button>
              <button type="button" className="sq-heart" aria-label="点赞" onClick={() => void like(c)}>
                {c.liked ? '❤️' : '🤍'}
              </button>
            </div>
          ))}
        </div>
      )}
      <div ref={end} className="cm-end">
        {items && items.length > 0 && (next === null ? '没有更多了' : '加载中…')}
      </div>
    </>
  );
}

/** 瀑布流的骨架：两列帖子卡（.cm-note），封面高低错开，下面两行标题、头像昵称和赞 */
function MasonrySkeleton() {
  return (
    <Skeleton>
      <MasonryBlocks />
    </Skeleton>
  );
}

function MasonryBlocks() {
  const cols = [
    [1.25, 0.9, 1.1],
    [0.95, 1.3, 0.8],
  ];
  return (
    <div className="cm-mason">
      {cols.map((col, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 两列固定
        <div key={k}>
          {col.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 占位
            <div key={i} className="cm-note">
              <Sk w="100%" r={0} className="cm-img-sk" style={{ aspectRatio: `1 / ${r}`, height: 'auto' }} />
              <SkText
                widths={['88%', (i + k) % 2 ? '52%' : '64%']}
                size={13}
                gap={7}
                style={{ margin: '10px 10px 0' }}
              />
              <footer>
                <Sk w={18} h={18} />
                <Sk w={56} h={11} />
                <span style={{ flex: 1 }} />
                <Sk w={26} h={11} />
              </footer>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 帖子栏的骨架（分类表还没回来时）：话题条 + 瀑布流 */
function NotesSkeleton() {
  return (
    <Skeleton>
      <div className="cm-chips cm-topics">
        {[44, 44, 44, 44, 44, 44].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
          <Sk key={i} w={w + (i % 3) * 8} h={30} />
        ))}
      </div>
      <MasonryBlocks />
    </Skeleton>
  );
}

/** 店铺卡片的骨架：和 .cm-shop 一样左图右字——店名、星级人均、类别地标距离、两个标签 */
function ShopCardsSkeleton() {
  return (
    <Skeleton className="cm-shops">
      <ShopBlocks />
    </Skeleton>
  );
}

function ShopBlocks() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="cm-shop cm-shop-skel">
          <Sk w={92} h={92} r={10} />
          <div className="cm-shop-tx" style={{ gap: 9, paddingTop: 2 }}>
            <Sk w={i % 2 ? '52%' : '66%'} h={16} />
            <Sk w="74%" h={12} />
            <Sk w="88%" h={12} />
            <span style={{ display: 'flex', gap: 6 }}>
              <Sk w={52} h={18} r={5} />
              <Sk w={64} h={18} r={5} />
            </span>
          </div>
        </div>
      ))}
    </>
  );
}

/** 附近栏的骨架（分类表还没回来时）：搜索框是真的样子，下面九个分类格 + 「全部」、排序条、店铺卡片 */
function NearbySkeleton() {
  return (
    <Skeleton>
      <div className="cm-search">
        <Search size={16} />
        <span style={{ fontSize: 15 }}>搜店名、吃的、修东西…</span>
      </div>
      <div className="cm-cats">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
          <span key={i} className="cm-cat-skel">
            <Sk w={42} h={42} r={13} />
            <Sk w={36} h={11} />
          </span>
        ))}
      </div>
      <div className="cm-sorts">
        <Sk w={56} h={14} />
        <Sk w={56} h={14} />
        <Sk w={56} h={14} />
      </div>
      <div className="cm-shops">
        <ShopBlocks />
      </div>
    </Skeleton>
  );
}

/** 附近店铺分类的 emoji 和方块底色（分类名称以后端为准，这里只管长相） */
const CAT_LOOK: Record<string, { emoji: string; color: string }> = {
  food: { emoji: '🍜', color: '#ff7a45' },
  market: { emoji: '🏪', color: '#3370ff' },
  fresh: { emoji: '🍎', color: '#20a35a' },
  laundry: { emoji: '👕', color: '#2d9cdb' },
  clean: { emoji: '🧹', color: '#9b51e0' },
  repair: { emoji: '🔧', color: '#7a8699' },
  hair: { emoji: '💇', color: '#ef6c9c' },
  pharmacy: { emoji: '💊', color: '#14a3a3' },
  pet: { emoji: '🐶', color: '#e2a400' },
};
const CAT_OTHER = { emoji: '🛍️', color: '#7a8699' };

function Nearby({ meta }: { meta: NearbyMeta }) {
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('near');
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  const [shops, setShops] = useState<ShopCard[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    setShops(undefined);
    listShops({ category, sort, q }).then(setShops, (e: Error) => setError(e.message));
  }, [category, sort, q]);
  useEffect(load, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);
  return (
    <>
      <label className="cm-search">
        <Search size={16} />
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="搜店名、吃的、修东西…"
          enterKeyHint="search"
        />
      </label>
      <div className="cm-cats">
        {Object.entries(meta.categories).map(([k, label]) => {
          const { emoji, color } = CAT_LOOK[k] ?? CAT_OTHER;
          return (
            <button key={k} className={category === k ? 'on' : ''} onClick={() => setCategory(category === k ? '' : k)}>
              <Emoji e={emoji} size={23} tile={42} color={color} />
              {label}
            </button>
          );
        })}
        <button className={category === '' ? 'on' : ''} onClick={() => setCategory('')}>
          <Emoji e="🗂️" size={23} tile={42} color="#3370ff" />
          全部
        </button>
      </div>
      <div className="cm-sorts">
        {Object.entries(meta.sorts).map(([k, label]) => (
          <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
            {label}
          </button>
        ))}
        <span>
          <MapPin size={12} />
          从小区大门算
        </span>
      </div>
      {error && <ErrorState message={error} onRetry={load} />}
      {!shops && !error && <ShopCardsSkeleton />}
      {shops?.length === 0 && <p className="cm-empty">附近没找到，换个词试试</p>}
      <div className="cm-shops">
        {shops?.map((s, i) => (
          <button
            type="button"
            key={s.id}
            className="cm-shop"
            style={{ '--i': Math.min(i, 8) } as React.CSSProperties}
            onClick={() => nav(`${ROOT}/shop/${s.id}`)}
          >
            <div className="cm-shop-img">
              {s.cover ? <img src={s.cover} alt="" loading="lazy" /> : <Emoji e="🏪" size={34} />}
            </div>
            <div className="cm-shop-tx">
              <h3>{s.name}</h3>
              <div className="cm-shop-rate">
                {s.rating !== null ? (
                  <>
                    <Stars value={s.rating} />
                    <b>{s.rating.toFixed(1)}</b>
                    <span>{s.reviews} 条</span>
                  </>
                ) : (
                  <span>还没有评价</span>
                )}
                {s.avg_fen > 0 && <span>人均 ¥{yuan(s.avg_fen)}</span>}
              </div>
              <div className="cm-shop-where">
                <span>
                  {s.sub || s.category_name} · {s.landmark}
                </span>
                <span>{distance(s.distance_m)}</span>
              </div>
              {s.tags.length > 0 && (
                <div className="cm-tags">
                  {s.tags.slice(0, 3).map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
              )}
              {s.deal && (
                <div className="cm-deal">
                  <em>惠</em>
                  {s.deal}
                </div>
              )}
            </div>
          </button>
        ))}
      </div>
      {shops && shops.length > 0 && <div className="cm-end">只列了小区附近的店</div>}
    </>
  );
}
