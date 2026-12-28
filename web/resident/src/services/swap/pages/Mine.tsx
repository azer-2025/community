import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleChipGroup, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getMine, getMyWants, priceText } from '../api';
import { CategoryArt, Masonry } from '../parts';

/** 我发布的、我想要的。 */
export default function Mine() {
  const [tab, setTab] = useState<'items' | 'wants'>('items');
  return (
    <div className="r-page sw-page">
      <NavBar title="我的闲置" />
      <div className="r-scroll sw-scroll">
        <AppleChipGroup<'items' | 'wants'>
          ariaLabel="我的闲置切换"
          variant="track"
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            { value: 'items', label: '我发布的' },
            { value: 'wants', label: '我想要的' },
          ]}
        />
        <div key={tab} className="ap-pane-enter">
          {tab === 'items' ? <Items /> : <Wants />}
        </div>
      </div>
    </div>
  );
}

function Items() {
  const [data, reload, error] = useLoad(getMine);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <ItemsSkeleton />;
  if (!data.items.length)
    return (
      <Empty>
        还没发过闲置。<Link to={`${BASE}/new`}>拍照发一件</Link>
      </Empty>
    );
  return <Masonry items={data.items} />;
}

function Wants() {
  const [data, reload, error] = useLoad(getMyWants);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <WantsSkeleton />;
  if (!data.items.length) return <Empty>还没点过「我想要」，去社区闲置逛逛</Empty>;
  return (
    <ul className="sw-list">
      {data.items.map((w) => (
        <li key={w.id}>
          <Link to={`${BASE}/item/${w.item.id}`}>
            <span className="sw-thumb">
              {w.item.cover ? (
                <img src={w.item.cover.thumb} alt="" />
              ) : (
                <CategoryArt category={w.item.category} size={24} />
              )}
            </span>
            <div>
              <b>{w.item.title}</b>
              <small>
                {priceText(w.item.price)} · {w.item.building}
              </small>
              {w.note && <p>{w.note}</p>}
            </div>
            <Pill tone={w.status === 'chosen' ? 'green' : w.status === 'passed' ? 'gray' : 'blue'}>
              {w.status_text}
            </Pill>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** 我发布的：两列卡片，自己发的件数不多，画一排两张 */
function ItemsSkeleton() {
  const cols = [[1], [1]];
  return (
    <Skeleton className="sw-grid">
      {cols.map((col, c) => (
        <div key={c === 0 ? 'l' : 'r'} className="sw-col">
          {col.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位卡
            <div key={i} className="sw-card">
              <Sk w="100%" r={0} style={{ aspectRatio: `1 / ${r}` }} />
              <div className="sw-card-body">
                <Sk w="76%" h={16} r={5} style={{ margin: '3px 0 5px' }} />
                <div className="sw-card-row">
                  <Sk w={42} h={20} r={5} />
                  <Sk w={34} h={11} />
                </div>
                <div className="sw-card-foot">
                  <Sk w="44%" h={11} />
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

/** 我想要的：白卡里一行一件，左缩略图、中间标题+价钱楼栋+留言、右边状态 */
function WantsSkeleton() {
  return (
    <Skeleton>
      <ul className="sw-list">
        {['70%', '52%', '62%', '46%'].map((w) => (
          <li key={w}>
            <div className="sw-sk-row">
              <Sk w={56} h={56} r={10} />
              <div>
                <Sk w={w} h={15} r={5} />
                <Sk w="40%" h={11} style={{ marginTop: 7 }} />
                <Sk w="66%" h={12} style={{ marginTop: 7 }} />
              </div>
              <Sk w={48} h={22} r={11} />
            </div>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
