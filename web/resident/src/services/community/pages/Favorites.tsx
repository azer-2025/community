// biome-ignore-all lint/a11y/noStaticElementInteractions: 整张卡片承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import { type Item, listFavorites } from '../v5api';
import '../v5.css';
import '../sq-home.css';

/** 我的收藏（D-297）：收藏过的闲置，点进去可取消 */
export default function Favorites() {
  const nav = useNavigate();
  const load = useCallback(() => listFavorites(), []);
  const [items, , error] = useLoad<Item[]>(load);

  return (
    <div className="sqx detail" style={{ paddingBottom: 40 }}>
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">我的收藏</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/mine')}>
          ⌂
        </button>
      </div>

      <div style={{ padding: '0 14px' }}>
        {error && <div className="empty">没取到：{error}</div>}
        {!items && !error && <div className="empty">正在加载…</div>}
        {items?.length === 0 && <div className="empty">还没收藏过闲置，去社区逛逛</div>}

        {(items || []).map((it) => (
          <div
            className="card"
            key={it.id}
            style={{ margin: '0 0 10px', cursor: 'pointer' }}
            onClick={() => nav(`/s/community/items/${it.id}`)}
          >
            <div className="thumb">
              <span className="badge-corner">闲置</span>
              {it.photos?.[0] ? (
                <img src={it.photos[0]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>📦</span>
              )}
            </div>
            <div className="body">
              <div className="title">{it.title}</div>
              <div className="desc">{it.description || it.category_name || '邻居发布'}</div>
              <div className="tags">
                <span className="tag">{it.category_name}</span>
              </div>
              <div className="bottom">
                <div>
                  <div className="price">{it.price_fen ? `¥${Math.round(it.price_fen / 100)} 元` : '免费送'}</div>
                  <div className="poster">
                    <span className="avatar">邻</span>
                    本小区
                  </div>
                </div>
                <span style={{ color: '#1677ff', fontWeight: 700 }}>♥</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
