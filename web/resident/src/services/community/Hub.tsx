import {
  Apple,
  HandHeart,
  LayoutGrid,
  MapPin,
  MessageCircle,
  PawPrint,
  Pill,
  Plus,
  Scissors,
  Search,
  Shirt,
  Sparkles,
  Store,
  UserRound,
  UtensilsCrossed,
  Wrench,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState } from '../../components';
import { yuan } from '../../pay/api';
import {
  ago,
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
import { Avatar, Chips, Masonry, NoteCard, Stars, useEndReached } from './ui';

export const ROOT = '/s/community';
const TABS = [
  ['notes', '帖子'],
  ['help', '求助'],
  ['nearby', '附近'],
] as const;
type Tab = (typeof TABS)[number][0];
const LAST_TAB = 'hys-community-tab';

/**
 * 社区三个入口（D-118）：帖子（照小红书，双列瀑布流）、求助、附近（照大众点评）。
 * 三栏左右滑切换（原生横向滚动 + 吸附，跟手），标签下面的横条跟着滑。每栏自己上下滚，切回来位置还在。
 * banner：放在帖子栏最上面的东西（演示页传物业通知进来）。bottomGap：底下有标签栏时留出空间。
 */
export function Hub({ title, banner, bottomGap = 0 }: { title?: ReactNode; banner?: ReactNode; bottomGap?: number }) {
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem(LAST_TAB) as Tab) || 'notes');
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
  const initial = useRef(tab);
  useEffect(() => {
    const el = track.current;
    if (el) el.scrollLeft = TABS.findIndex(([k]) => k === initial.current) * el.clientWidth;
  }, []);

  const onScroll = () => {
    const el = track.current;
    if (!el || !bar.current) return;
    const p = el.scrollLeft / el.clientWidth; // 0～2，滑到一半就是 0.5
    bar.current.style.transform = `translateX(${p * 100}%)`;
    const k = TABS[Math.round(p)][0];
    if (k !== tab) {
      setTab(k);
      sessionStorage.setItem(LAST_TAB, k);
    }
  };
  const go = (k: Tab) => {
    const el = track.current;
    if (el) el.scrollTo({ left: TABS.findIndex(([x]) => x === k) * el.clientWidth, behavior: 'smooth' });
  };

  const unread = meta?.me.unread ?? 0;
  return (
    <div className="cm-hub" style={{ '--gap-b': `${bottomGap}px` } as React.CSSProperties}>
      <header className="cm-hub-top">
        {title}
        <nav className="cm-tabs" aria-label="社区">
          {TABS.map(([k, label]) => (
            <button key={k} className={k === tab ? 'on' : ''} aria-current={k === tab} onClick={() => go(k)}>
              {label}
            </button>
          ))}
          <span className="cm-tabs-bar" ref={bar} aria-hidden>
            <i />
          </span>
        </nav>
        <button className="cm-me-btn" aria-label="我的社区" onClick={() => nav(`${ROOT}/me`)}>
          <UserRound size={21} strokeWidth={1.9} />
          {unread > 0 && <em>{unread > 9 ? '9+' : unread}</em>}
        </button>
      </header>
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="cm-track" ref={track} onScroll={onScroll}>
          <section className="cm-pane" aria-label="帖子">
            {meta && <Notes meta={meta} banner={banner} />}
          </section>
          <section className="cm-pane" aria-label="求助">
            {meta && <Helps meta={meta} />}
          </section>
          <section className="cm-pane" aria-label="附近">
            {nmeta && <Nearby meta={nmeta} />}
          </section>
        </div>
      )}
      {tab !== 'nearby' && (
        <button
          className={`cm-fab${tab === 'help' ? ' help' : ''}`}
          onClick={() => nav(`${ROOT}/new?kind=${tab === 'help' ? 'help' : 'note'}`)}
        >
          {tab === 'help' ? <HandHeart size={20} /> : <Plus size={22} strokeWidth={2.4} />}
          <span>{tab === 'help' ? '我要求助' : '发帖'}</span>
        </button>
      )}
    </div>
  );
}

/** 一栏的列表：第一页、翻页、出错重试 */
function usePaged<T extends { id: number }>(
  fetch: (before?: number) => Promise<{ items: T[]; next: number | null }>,
  key: string,
) {
  const [items, setItems] = useState<T[]>();
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const first = useCallback(() => {
    setError('');
    setItems(undefined);
    fetchRef.current().then(
      (r) => {
        setItems(r.items);
        setNext(r.next);
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 筛选条件变了（key）重新拉第一页
  useEffect(first, [key]);
  const more = () => {
    if (busy || next === null) return;
    setBusy(true);
    fetchRef.current(next).then(
      (r) => {
        setItems((list) => [...(list ?? []), ...r.items.filter((x) => !list?.some((y) => y.id === x.id))]);
        setNext(r.next);
        setBusy(false);
      },
      (e: Error) => {
        setError(e.message);
        setBusy(false);
      },
    );
  };
  return { items, setItems, next, error, first, more };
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
        <Masonry
          items={items}
          render={(c, i) => (
            <NoteCard key={c.id} c={c} i={i} onOpen={() => nav(`${ROOT}/post/${c.id}`)} onLike={() => like(c)} />
          )}
        />
      )}
      <div ref={end} className="cm-end">
        {items && items.length > 0 && (next === null ? '没有更多了' : '加载中…')}
      </div>
    </>
  );
}

function MasonrySkeleton() {
  return (
    <div className="cm-mason sk">
      {[0, 1].map((k) => (
        <div key={k}>
          {[1.25, 0.9, 1.1].map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 占位
            <i key={i} className="sk" style={{ aspectRatio: `1 / ${k ? 2.2 - r : r}` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

const STATUS_TONE: Record<string, string> = { open: 'blue', taken: 'orange', solved: 'green', closed: 'gray' };
const KIND_ICON: Record<string, string> = {
  borrow: '借',
  hand: '帮',
  ask: '问',
  lost: '寻',
  pickup: '取',
  other: '其',
};

function Helps({ meta }: { meta: Meta }) {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const nav = useNavigate();
  const { items, next, error, first, more } = usePaged(
    (before) => listPosts({ kind: 'help', status, help_kind: kind, before }),
    `${status}:${kind}`,
  );
  const end = useEndReached(more, next !== null);
  return (
    <>
      <div className="cm-help-filter">
        <div className="cm-seg" role="tablist">
          {[
            ['open', '待帮忙'],
            ['', '全部'],
          ].map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={status === k}
              className={status === k ? 'on' : ''}
              onClick={() => setStatus(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <Chips
          items={[['', '全部分类'], ...(Object.entries(meta.help_kinds) as [string, string][])]}
          value={kind}
          onChange={setKind}
        />
      </div>
      {error && !items && <ErrorState message={error} onRetry={first} />}
      {!items && !error && (
        <div className="cm-helps">
          {[0, 1, 2].map((i) => (
            <i key={i} className="sk cm-help-sk" />
          ))}
        </div>
      )}
      {items?.length === 0 && <p className="cm-empty">{status === 'open' ? '现在没有等人帮忙的求助' : '还没有求助'}</p>}
      <div className="cm-helps">
        {items?.map((c, i) => (
          <button
            type="button"
            key={c.id}
            className="cm-help"
            style={{ '--i': Math.min(i, 8) } as React.CSSProperties}
            onClick={() => nav(`${ROOT}/post/${c.id}`)}
          >
            <header>
              <span className={`cm-kind k-${c.help_kind}`}>
                <b>{KIND_ICON[c.help_kind]}</b>
                {c.help_kind_name}
              </span>
              <span className={`cm-status t-${STATUS_TONE[c.status]}`}>{c.status_name}</span>
            </header>
            <div className="cm-help-main">
              <div>
                <h3>{c.title}</h3>
                {c.excerpt && <p>{c.excerpt}</p>}
              </div>
              {c.cover && <img src={c.cover.url} alt="" loading="lazy" />}
            </div>
            <footer>
              <Avatar person={c.author} size={20} />
              <span className="cm-who">
                {c.author.nickname} · {c.author.where}
              </span>
              <time>{ago(c.created_at)}</time>
              {c.comments > 0 && (
                <span className="cm-help-c">
                  <MessageCircle size={13} />
                  {c.comments}
                </span>
              )}
            </footer>
          </button>
        ))}
      </div>
      <div ref={end} className="cm-end">
        {items && items.length > 0 && (next === null ? '没有更多了' : '加载中…')}
      </div>
    </>
  );
}

const CAT_ICON: Record<string, typeof Store> = {
  food: UtensilsCrossed,
  market: Store,
  fresh: Apple,
  laundry: Shirt,
  clean: Sparkles,
  repair: Wrench,
  hair: Scissors,
  pharmacy: Pill,
  pet: PawPrint,
};
const CAT_TONE: Record<string, string> = {
  food: '#ff7a45',
  market: '#3370ff',
  fresh: '#20a35a',
  laundry: '#2d9cdb',
  clean: '#9b51e0',
  repair: '#7a8699',
  hair: '#ef6c9c',
  pharmacy: '#14a3a3',
  pet: '#e2a400',
};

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
          const Icon = CAT_ICON[k];
          return (
            <button key={k} className={category === k ? 'on' : ''} onClick={() => setCategory(category === k ? '' : k)}>
              <span style={{ color: CAT_TONE[k], background: `${CAT_TONE[k]}1a` }}>
                <Icon size={21} strokeWidth={1.8} />
              </span>
              {label}
            </button>
          );
        })}
        <button className={category === '' ? 'on' : ''} onClick={() => setCategory('')}>
          <span style={{ color: '#3370ff', background: '#3370ff1a' }}>
            <LayoutGrid size={21} strokeWidth={1.8} />
          </span>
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
      {!shops && !error && (
        <div className="cm-shops">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className="sk cm-shop-sk" />
          ))}
        </div>
      )}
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
              {s.cover ? <img src={s.cover} alt="" loading="lazy" /> : <Store size={28} strokeWidth={1.4} />}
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
