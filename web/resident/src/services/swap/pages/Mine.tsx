import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, getMine, getMyWants, priceText } from '../api';
import { CategoryArt, Masonry } from '../parts';

/** 我发布的、我想要的。 */
export default function Mine() {
  const [tab, setTab] = useState<'items' | 'wants'>('items');
  return (
    <div className="r-page sw-page">
      <NavBar title="我的闲置" />
      <div className="r-scroll sw-scroll">
        <div className="sw-seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'items'} onClick={() => setTab('items')}>
            我发布的
          </button>
          <button type="button" role="tab" aria-selected={tab === 'wants'} onClick={() => setTab('wants')}>
            我想要的
          </button>
        </div>
        {tab === 'items' ? <Items /> : <Wants />}
      </div>
    </div>
  );
}

function Items() {
  const [data, reload, error] = useLoad(getMine);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading variant="grid" />;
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
  if (!data) return <Loading />;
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
