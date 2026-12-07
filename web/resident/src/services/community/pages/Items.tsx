import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type Item, listItems, requestItem } from '../v5api';
import '../v5.css';

/** 闲置短借：申请即锁物品，别人抢不到 */
export default function Items() {
  const nav = useNavigate();
  const load = useCallback(() => listItems(), []);
  const [data, reload, error] = useLoad<Item[]>(load);
  const [msg, setMsg] = useState('');

  async function borrow(id: number) {
    setMsg('');
    try {
      await requestItem(id);
      setMsg('已申请，等主人同意');
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <NavBar title="闲置出租" />
      <div className="v5-page">
        <div className="v5-h">
          本小区闲置 <small>不收押金，线下一手交</small>
        </div>
        <button
          type="button"
          className="v5-btn"
          style={{ width: '100%', marginBottom: 10 }}
          onClick={() => nav('/s/community/items/new')}
        >
          挂一件闲置
        </button>
        <button
          type="button"
          className="v5-btn ghost"
          style={{ width: '100%', marginBottom: 10 }}
          onClick={() => nav('/s/community/ai-draft')}
        >
          说一句就能发
        </button>
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.length === 0 && <div className="v5-card v5-muted">还没有人挂东西，你可以第一个挂上去</div>}
        {data?.map((i: Item) => (
          <div className="v5-card" key={i.id}>
            {i.photos?.[0] ? (
              <img
                src={i.photos[0]}
                alt={i.title}
                style={{ width: '100%', height: 160, objectFit: 'cover', borderRadius: 12 }}
              />
            ) : (
              <div className="v5-thumb">📦</div>
            )}
            <div className="v5-row" style={{ marginTop: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{i.title}</div>
                <div className="v5-muted">{i.description || i.category_name}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: i.price_fen ? 'var(--red)' : 'var(--green)' }}>
                  {i.price_fen ? `¥${(i.price_fen / 100).toFixed(0)}` : '免费送'}
                </div>
                <div className="v5-muted">{i.price_fen ? '一口价' : '白送'}</div>
              </div>
            </div>
            <div className="v5-row" style={{ marginTop: 10 }}>
              <span className={'v5-pill' + (i.status === 'available' ? ' green' : '')}>{i.status_name}</span>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className="v5-btn ghost"
                onClick={() => nav(`/s/community/report?type=item&id=${i.id}`)}
              >
                举报
              </button>
              <button type="button" className="v5-btn ghost" onClick={() => nav(`/s/community/items/${i.id}/chat`)}>
                私信
              </button>
              <button
                type="button"
                className={'v5-btn' + (i.status === 'available' ? '' : ' off')}
                disabled={i.status !== 'available'}
                onClick={() => borrow(i.id)}
              >
                {i.status === 'available' ? '我想要' : i.status_name}
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
