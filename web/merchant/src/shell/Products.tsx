import { Plus, Tag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { addProduct, editProduct, getProducts, type Product } from '../api/shop';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
/** 「12.5」→ 1250；空的是 null，不是数是 NaN */
const toFen = (yuan: string) => (yuan.trim() ? Math.round(Number(yuan) * 100) : null);
const yuan = (fen: number | null) => (fen === null ? '' : String(fen / 100));

/**
 * 商品管理（D-218，docs/rules/shop.md「商品管理」）：店长按门店加商品、改名字分类单价、上架下架。
 * 不删除，不卖了就下架：下架的不出现在周边好店、营销文案和补货建议里，以前的订单照常算。
 */
export function Products({ back }: { back: () => void }) {
  const { me } = useHome();
  const stores = me.merchant.store_list;
  const [store, setStore] = useState<number | null>(stores[0]?.id ?? null);
  const [items, setItems] = useState<Product[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (store === null) return;
    setItems(null);
    setError('');
    getProducts(store).then(setItems, (e: unknown) => setError(errorText(e)));
  }, [store]);
  const put = (p: Product) =>
    setItems(
      (list) => list && (list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [p, ...list]),
    );
  const onSale = items?.filter((p) => p.active) ?? [];
  const off = items?.filter((p) => !p.active) ?? [];

  return (
    <SubPage title="商品管理" back={back}>
      <StorePicker stores={stores} value={store} onChange={setStore} all={false} />
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!items && !error && <i className="sk mc-ord-sk" />}
      {items && store !== null && (
        <>
          {adding ? (
            <ProductForm storeId={store} close={() => setAdding(false)} onSaved={put} />
          ) : (
            <button className="dm-btn dm-btn-l dm-full mc-add" onClick={() => setAdding(true)}>
              <Plus size={16} />
              加商品
            </button>
          )}
          <div className="dm-sec">
            <b>在售</b>
            <span>{onSale.length} 样</span>
          </div>
          <div className="dm-group">
            {onSale.length === 0 && <div className="dm-empty">还没有在售的商品</div>}
            {onSale.map((p) => (
              <ProductRow key={p.id} p={p} onSaved={put} />
            ))}
          </div>
          {off.length > 0 && (
            <>
              <div className="dm-sec">
                <b>已下架</b>
                <span>{off.length} 样</span>
              </div>
              <div className="dm-group">
                {off.map((p) => (
                  <ProductRow key={p.id} p={p} onSaved={put} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </SubPage>
  );
}

function ProductRow({ p, onSaved }: { p: Product; onSaved: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="dm-row" onClick={() => setOpen((v) => !v)}>
        <span className="dm-tile dm-c" style={tone(p.active ? TONE.yellow : TONE.gray)}>
          <Tag size={18} />
        </span>
        <span className="dm-tx">
          <b>{p.name}</b>
          <small>{p.category || '没填分类'}</small>
        </span>
        <span className="dm-rv">{p.price_fen === null ? '没填价' : `${p.price_fen / 100} 元`}</span>
      </button>
      {open && <ProductForm product={p} storeId={p.store_id} close={() => setOpen(false)} onSaved={onSaved} />}
    </>
  );
}

function ProductForm({
  product,
  storeId,
  close,
  onSaved,
}: {
  product?: Product;
  storeId: number;
  close: () => void;
  onSaved: (p: Product) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(product?.name ?? '');
  const [category, setCategory] = useState(product?.category ?? '');
  const [price, setPrice] = useState(yuan(product?.price_fen ?? null));
  const [busy, setBusy] = useState(false);
  const fen = toFen(price);
  const ok = !!name.trim() && (fen === null || (Number.isFinite(fen) && fen > 0));
  const run = (call: Promise<Product>, done: string) => {
    setBusy(true);
    call
      .then(
        (p) => {
          onSaved(p);
          close();
          toast(done);
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const save = () => {
    if (!product) return run(addProduct({ store_id: storeId, name, category, price_fen: fen }), '已加上');
    run(editProduct(product.id, { name, category, ...(fen !== null ? { price_fen: fen } : {}) }), '已保存');
  };
  return (
    <div className={product ? 'mc-edit' : 'dm-group mk-form'}>
      <label className="mk-f">
        <span>商品名</span>
        <input className="mk-edit" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="mk-f">
        <span>分类（周边好店按它分组）</span>
        <input className="mk-edit" value={category} maxLength={20} onChange={(e) => setCategory(e.target.value)} />
      </label>
      <label className="mk-f">
        <span>单价（元）{fen === null && '，不填居民看不到'}</span>
        <input className="mk-edit" value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
      </label>
      <div className="dm-two">
        {product ? (
          <button
            className="dm-btn dm-btn-l"
            disabled={busy}
            onClick={() =>
              run(editProduct(product.id, { active: !product.active }), product.active ? '已下架' : '已上架')
            }
          >
            {product.active ? '下架' : '上架'}
          </button>
        ) : (
          <button className="dm-btn dm-btn-l" onClick={close}>
            取消
          </button>
        )}
        <button className="dm-btn" disabled={busy || !ok} onClick={save}>
          {product ? '保存' : '加上'}
        </button>
      </div>
    </div>
  );
}
