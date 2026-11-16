import { Link } from 'react-router-dom';
import { Emoji } from '../../components';
import { BASE, type Brief, priceText } from './api';

/** 每个分类的 emoji */
const EMOJI: Record<string, string> = {
  furniture: '🛋️',
  appliance: '📺',
  digital: '📱',
  baby: '🍼',
  books: '📚',
  clothes: '👕',
  sports: '🚲',
  daily: '🧴',
  other: '📦',
};

/** 没有照片时（演示数据）在分类淡色底上放个分类 emoji */
export function CategoryArt({ category, size = 40 }: { category: string; size?: number }) {
  return (
    <span className={`sw-art c-${category}`}>
      <Emoji e={EMOJI[category] ?? '📦'} size={size + 2} />
    </span>
  );
}

export function ItemCard({ item, i = 0 }: { item: Brief; i?: number }) {
  const ratio = item.cover ? Math.min(Math.max(item.cover.height / item.cover.width, 0.75), 1.33) : 1;
  return (
    <Link to={`${BASE}/item/${item.id}`} className="sw-card sw-in" style={{ '--i': i } as React.CSSProperties}>
      <div className="sw-cover" style={{ aspectRatio: `1 / ${ratio}` }}>
        {item.cover ? <img src={item.cover.thumb} alt="" loading="lazy" /> : <CategoryArt category={item.category} />}
        {item.status !== 'on' && <span className="sw-badge">{item.status_text}</span>}
      </div>
      <div className="sw-card-body">
        <h3>{item.title}</h3>
        <div className="sw-card-row">
          <b className={item.free ? 'free' : ''}>{priceText(item.price)}</b>
          <small>{item.condition_text}</small>
        </div>
        <div className="sw-card-foot">
          <span>
            {item.building} · {item.seller}
          </span>
          {item.want_count > 0 && <span>{item.want_count} 人想要</span>}
        </div>
      </div>
    </Link>
  );
}

/** 两列瀑布流：按顺序左右交替放 */
export function Masonry({ items }: { items: Brief[] }) {
  const cols: Brief[][] = [[], []];
  items.forEach((it, i) => {
    cols[i % 2].push(it);
  });
  return (
    <div className="sw-grid">
      {cols.map((col, c) => (
        <div key={c === 0 ? 'left' : 'right'} className="sw-col">
          {col.map((it, i) => (
            <ItemCard key={it.id} item={it} i={i * 2 + c} />
          ))}
        </div>
      ))}
    </div>
  );
}
