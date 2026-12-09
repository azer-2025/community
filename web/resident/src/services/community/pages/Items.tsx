import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type Item, listItems, requestItem } from '../v5api';
import '../v5.css';
import '../sq-ui.css';

const CATS: [string, string][] = [
  ['', '全部'],
  ['tool', '工具'],
  ['baby', '母婴'],
  ['appliance', '家电'],
  ['book', '图书'],
  ['outdoor', '户外'],
];

/** 闲置（按 sq.html 重排）：搜索 + chip 筛选 + 图左文右卡片 + 橙色价格 */
export default function Items() {
  const nav = useNavigate();
  const load = useCallback(() => listItems(), []);
  const [data, reload, error] = useLoad<Item[]>(load);
  const [cat, setCat] = useState('');
  const [kw, setKw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(0);

  const shown = useMemo(() => {
    const list = data || [];
    return list.filter((i) => (!cat || i.category === cat) && (!kw || `${i.title}${i.description}`.includes(kw)));
  }, [data, cat, kw]);

  async function want(id: number) {
    setBusy(id);
    setMsg('');
    try {
      await requestItem(id);
      setMsg('已经告诉卖家了，等对方同意');
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(0);
    }
  }

  return (
    <>
      <NavBar title="闲置好物" />
      <div className="sq-page">
        <div className="sq-head">
          <div className="sq-title">闲置好物</div>
          <div className="sq-sub">邻居用不上的，正好你需要 · 当面交易</div>
          <div className="sq-search">
            <span>🔍</span>
            <input placeholder="搜闲置、找好物…" value={kw} onChange={(e) => setKw(e.target.value)} />
            <button type="button" className="sq-search-btn" onClick={() => reload()}>
              搜索
            </button>
          </div>
        </div>

        <div className="sq-chips">
          {CATS.map(([k, label]) => (
            <button key={k} type="button" className={cat === k ? 'sq-chip on' : 'sq-chip'} onClick={() => setCat(k)}>
              {label}
            </button>
          ))}
        </div>

        {msg && <div className="sq-empty">{msg}</div>}
        {error && <div className="sq-empty">没取到：{error}</div>}
        {!data && !error && <div className="sq-empty">正在加载…</div>}
        {data && shown.length === 0 && <div className="sq-empty">这里还没有东西，点右下角发布第一件</div>}

        <div className="sq-list">
          {shown.map((i: Item) => (
            <div className="sq-card" key={i.id}>
              <div className="sq-thumb">
                {i.photos?.[0] ? <img src={i.photos[0]} alt={i.title} /> : '📦'}
                <span className="sq-thumb-tag">闲置</span>
              </div>
              <div className="sq-body">
                <div className="sq-card-title">{i.title}</div>
                <div className="sq-card-desc">{i.description || i.category_name}</div>
                <div className="sq-tags">
                  <span className="sq-tag">{i.category_name}</span>
                  <span className="sq-tag peach">当面自提</span>
                  {i.status !== 'available' && <span className="sq-tag gray">{i.status_name}</span>}
                </div>
                <div className="sq-price">
                  {i.price_fen ? (
                    <>
                      <i>¥</i>
                      <em>{(i.price_fen / 100).toFixed(0)}</em>
                      <span>元</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--sq-mint-ink)', fontWeight: 700, fontSize: 15 }}>免费送</span>
                  )}
                </div>
                <div className="sq-meta">🏘️ 本小区 · 刚刚</div>
              </div>
              <button
                type="button"
                className="sq-primary"
                style={{ alignSelf: 'flex-end' }}
                disabled={busy === i.id || i.status !== 'available'}
                onClick={() => want(i.id)}
              >
                {i.status === 'available' ? '我想要' : i.status_name}
              </button>
              <button
                type="button"
                className="sq-heart"
                aria-label="私信"
                onClick={() => nav(`/s/community/items/${i.id}/chat`)}
              >
                💬
              </button>
            </div>
          ))}
        </div>

        <button type="button" className="sq-fab" onClick={() => nav('/s/community/items/new')}>
          ＋ 发布
        </button>
      </div>
    </>
  );
}
