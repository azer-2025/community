import { PackageCheck, PackageSearch, Snail, TrendingDown, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getRanking, getRestock, type Ranking, type Restock } from '../api/shop';
import { fen } from './board';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { TONE, tone } from './ui';
import './biz.css';

const short = (iso: string) => iso.slice(5).replace('-', '/');
/** 「鲜多多生鲜（东门店）」→「东门店」：一行里放不下全名 */
const shop = (name: string) => name.match(/（(.+)）/)?.[1] ?? name;

/**
 * 商品与补货（B4-46、B4-47）：最近 7 天的爆品和卖不动的，按库存和日均销量给补货建议。店长才能看。
 * 补货只给有库存数据的商品（docs/rules/shop.md「补货建议」），没有的提示去导入。
 */
export function Goods({ back }: { back: () => void }) {
  const { me } = useHome();
  const nav = useNavigate();
  const [storeId, setStoreId] = useState<number | null>(null);
  const [rank, setRank] = useState<Ranking | null>(null);
  const [stock, setStock] = useState<Restock[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setRank(null);
    setStock(null);
    setError('');
    const fail = (e: unknown) => live && setError(e instanceof ApiError ? e.message : String(e));
    getRanking(storeId).then((r) => live && setRank(r), fail);
    getRestock(storeId).then((r) => live && setStock(r), fail);
    return () => {
      live = false;
    };
  }, [storeId]);

  const need = stock?.flatMap((s) => s.items.filter((x) => x.need).map((x) => ({ ...x, store: s.store }))) ?? [];
  const multi = (stock?.length ?? 0) > 1;

  return (
    <SubPage title="商品与补货" back={back}>
      <StorePicker stores={me.merchant.store_list} value={storeId} onChange={setStoreId} />
      {error && <div className="dm-banner">没读出来：{error}</div>}

      <div className="dm-sec">
        <b>该补货了</b>
        {stock && <span>{need.length ? `${need.length} 样` : '都够卖'}</span>}
      </div>
      <div className="dm-group">
        {!stock && !error && <i className="sk dm-row-sk" />}
        {stock && need.length === 0 && stock.some((s) => s.has_stock) && (
          <div className="dm-empty">有库存数的商品都够卖 3 天以上</div>
        )}
        {need.map((x) => (
          <div key={`${x.store}-${x.product_id}`} className="dm-row">
            <span className="dm-tile dm-c" style={tone(x.left === 0 ? TONE.red : TONE.orange)}>
              <PackageSearch size={18} />
            </span>
            <span className="dm-tx">
              <b>{x.name}</b>
              <small>
                {multi && `${shop(x.store)} · `}
                {x.left === 0 ? '估计已经卖完' : `还剩约 ${x.left}，够卖 ${x.cover_days} 天`} · 日均 {x.daily}
              </small>
            </span>
            <span className="dm-rv mc-need">补 {x.suggest}</span>
          </div>
        ))}
      </div>
      {stock
        ?.filter((s) => !s.has_stock)
        .map((s) => (
          <button key={s.store_id} className="dm-group mc-nostock" onClick={() => nav('/sales')}>
            {s.store} 还没有库存数据：导入带库存的报表或在「销售数据」里手工录库存后，才能给补货建议
          </button>
        ))}

      {stock?.some((s) => s.items.some((x) => !x.need)) && (
        <>
          <div className="dm-sec">
            <b>库存够的</b>
          </div>
          <div className="dm-group">
            {stock.flatMap((s) =>
              s.items
                .filter((x) => !x.need)
                .map((x) => (
                  <div key={`${s.store_id}-${x.product_id}`} className="dm-row">
                    <span className="dm-tile dm-c" style={tone(TONE.green)}>
                      <PackageCheck size={18} />
                    </span>
                    <span className="dm-tx">
                      <b>{x.name}</b>
                      <small>
                        {multi && `${shop(s.store)} · `}
                        {short(x.on_date)} 盘点 {x.stock}，之后卖了 {x.sold_since}
                      </small>
                    </span>
                    <span className="dm-rv">{x.cover_days === null ? '最近没卖' : `够 ${x.cover_days} 天`}</span>
                  </div>
                )),
            )}
          </div>
        </>
      )}

      <div className="dm-sec">
        <b>这一周卖得火的</b>
        {rank && (
          <span>
            {short(rank.start)}–{short(rank.end)}
          </span>
        )}
      </div>
      <div className="dm-group">
        {!rank && !error && <i className="sk dm-row-sk" />}
        {rank?.hot.length === 0 && <div className="dm-empty">这一周没有卖出东西的记录</div>}
        {rank?.hot.map((h, i) => (
          <div key={h.name} className="dm-row">
            <span className="dm-tile dm-c" style={tone(i === 0 ? TONE.red : TONE.orange)}>
              {h.change_pct !== null && h.change_pct < 0 ? <TrendingDown size={18} /> : <TrendingUp size={18} />}
            </span>
            <span className="dm-tx">
              <b>{h.name}</b>
              <small>
                上周 {h.prev_qty}
                {h.change_pct !== null && `，${h.change_pct >= 0 ? '多' : '少'} ${Math.abs(h.change_pct)}%`}
              </small>
            </span>
            <span className="dm-rv">
              {h.qty} 份 · {fen(h.amount_fen)}
            </span>
          </div>
        ))}
      </div>

      <div className="dm-sec">
        <b>卖不动的</b>
        {rank && <span>低于平均（{rank.avg_qty} 份）的三成</span>}
      </div>
      <div className="dm-group">
        {rank?.slow.length === 0 && <div className="dm-empty">没有卖不动的，在售商品这一周都有走量</div>}
        {rank?.slow.map((s) => (
          <div key={s.name} className="dm-row">
            <span className="dm-tile dm-c" style={tone(TONE.gray)}>
              <Snail size={18} />
            </span>
            <span className="dm-tx">
              <b>{s.name}</b>
              <small>上周 {s.prev_qty}</small>
            </span>
            <span className="dm-rv">{s.qty} 份</span>
          </div>
        ))}
      </div>
      {rank && rank.slow.length > 0 && (
        <div className="mc-asks">
          <button className="dm-btn" onClick={() => nav('/marketing')}>
            给卖不动的写条营销文案
          </button>
        </div>
      )}
    </SubPage>
  );
}
