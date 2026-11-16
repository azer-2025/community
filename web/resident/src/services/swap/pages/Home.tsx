import { Camera, Search, UserRound, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, type Brief, getMeta, listItems } from '../api';
import { Masonry } from '../parts';

/** 社区闲置：只在本小区可见。按分类、免费送筛，标题里搜；右上角是我发布的、我想要的。 */
export default function Home() {
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [category, setCategory] = useState('');
  const [free, setFree] = useState(false);
  const [typing, setTyping] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Brief[]>();
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick 是「重试」
  useEffect(() => {
    let alive = true;
    setItems(undefined);
    setError('');
    listItems({ category, free, q }).then(
      (r) => {
        if (!alive) return;
        setItems(r.items);
        setNext(r.next);
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [category, free, q, tick]);

  const loadMore = async () => {
    if (!next) return;
    setMore(true);
    try {
      const r = await listItems({ category, free, q, before: next });
      setItems((list) => [...(list ?? []), ...r.items]);
      setNext(r.next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMore(false);
    }
  };

  return (
    <div className="r-page sw-page">
      <NavBar
        title="邻里闲置"
        right={
          <Link to={`${BASE}/mine`} className="sw-icon" aria-label="我的闲置">
            <UserRound size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll sw-scroll">
        <form
          className="sw-search"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(typing.trim());
          }}
        >
          <Search size={18} />
          <input
            value={typing}
            onChange={(e) => setTyping(e.target.value)}
            placeholder="搜搜邻居在出什么"
            enterKeyHint="search"
            maxLength={30}
          />
          {typing && (
            <button
              type="button"
              aria-label="清空"
              onClick={() => {
                setTyping('');
                setQ('');
              }}
            >
              <X size={16} />
            </button>
          )}
        </form>
        {metaError ? (
          <ErrorState message={metaError} onRetry={reloadMeta} />
        ) : (
          <div className="sw-chips" role="tablist">
            <button
              type="button"
              aria-pressed={!category && !free}
              onClick={() => {
                setCategory('');
                setFree(false);
              }}
            >
              全部
            </button>
            <button type="button" aria-pressed={free} className="free" onClick={() => setFree((f) => !f)}>
              免费送
            </button>
            {!meta && (
              <Skeleton className="sw-sk-chips">
                {[42, 42, 42, 56].map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
                  <Sk key={i} w={w + 28} h={32} r={16} />
                ))}
              </Skeleton>
            )}
            {meta &&
              Object.entries(meta.categories).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={category === k}
                  onClick={() => setCategory((c) => (c === k ? '' : k))}
                >
                  {v}
                </button>
              ))}
          </div>
        )}
        <p className="sw-note">只有本小区绑定了房屋的邻居看得到 · 面交自提，当面付款</p>
        {error ? (
          <ErrorState message={error} onRetry={() => setTick((t) => t + 1)} />
        ) : !items ? (
          <HomeSkeleton />
        ) : items.length === 0 ? (
          <Empty>{q || category || free ? '没找到合适的，换个条件看看' : '小区里还没人发闲置，来发第一件吧'}</Empty>
        ) : (
          <>
            <Masonry items={items} />
            {next && (
              <div className="sw-more">
                <Button kind="ghost" loading={more} onClick={loadMore}>
                  看更多
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      <Link to={`${BASE}/new`} className="sw-fab">
        <Camera size={20} />
        拍照发闲置
      </Link>
    </div>
  );
}

/** 两列瀑布流：每张卡方形封面 + 标题一行 + 价钱成色 + 楼栋卖家，左右列封面高矮错开 */
function HomeSkeleton() {
  const cols = [
    [1, 1, 1],
    [1, 1, 1],
  ];
  return (
    <Skeleton className="sw-grid">
      {cols.map((col, c) => (
        <div key={c === 0 ? 'l' : 'r'} className="sw-col">
          {col.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位卡
            <div key={i} className="sw-card">
              <Sk w="100%" r={0} style={{ aspectRatio: `1 / ${r}` }} />
              <div className="sw-card-body">
                <Sk w={['70%', '56%', '78%'][i]} h={16} r={5} style={{ margin: '3px 0 5px' }} />
                <div className="sw-card-row">
                  <Sk w={46} h={20} r={5} />
                  <Sk w={34} h={11} />
                </div>
                <div className="sw-card-foot">
                  <Sk w="58%" h={11} />
                  <Sk w={44} h={11} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </Skeleton>
  );
}
