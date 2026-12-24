import { Camera, Plus, Tag } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import {
  addProduct,
  editProduct,
  getProducts,
  type PhotoRef,
  type Product,
  productPhoto,
  recognizeProduct,
} from '../api/shop';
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
 * 拍商品（D-225）：拍一张，看图模型认出商品名、分类、价签上的价格填进来，店长改了再存；照片、轮播图和详情描述居民在社区优选商品详情页和周边好店看得到。
 * 从首页「+ → 拍商品」进来带 ?snap=1，直接打开相机。
 */

/** 拍好的照片和认出来的东西：填进「加商品」 */
interface Shot {
  ref: PhotoRef;
  thumb: string;
  name: string;
  category: string;
  price_fen: number | null;
  /** 还在认 */
  reading: boolean;
}
export function Products({ back }: { back: () => void }) {
  const { me } = useHome();
  const stores = me.merchant.store_list;
  const [store, setStore] = useState<number | null>(stores[0]?.id ?? null);
  const [items, setItems] = useState<Product[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [shot, setShot] = useState<Shot | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  // 从首页「拍商品」进来：直接打开相机（只打开一次，打开后把 ?snap=1 去掉）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只看进来时带没带 snap
  useEffect(() => {
    if (params.get('snap') !== '1') return;
    camera.current?.click();
    setParams({}, { replace: true });
  }, []);
  const snap = async (file: File | undefined) => {
    if (!file) return;
    try {
      const saved = await productPhoto(file);
      const ref = { photo_id: saved.photo_id, thumb_id: saved.thumb_id };
      setShot({ ref, thumb: saved.thumb, name: '', category: '', price_fen: null, reading: true });
      setAdding(true);
      const g = await recognizeProduct(ref).catch((e: unknown) => {
        toast(`没认出来，自己填一下：${errorText(e)}`);
        return null;
      });
      setShot((cur) => cur && { ...cur, ...(g ?? {}), reading: false });
      if (g?.same_name_id) toast(`店里已经有「${g.name}」了：存成新商品要改个名字，或在列表里点它换照片`);
    } catch (e) {
      toast(errorText(e));
    }
  };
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
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          snap(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <StorePicker stores={stores} value={store} onChange={setStore} all={false} />
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!items && !error && <i className="sk mc-ord-sk" />}
      {items && store !== null && (
        <>
          {adding ? (
            <ProductForm
              key={shot ? `${shot.ref.photo_id}-${shot.reading}` : 'new'}
              storeId={store}
              shot={shot}
              close={() => {
                setAdding(false);
                setShot(null);
              }}
              onSaved={put}
            />
          ) : (
            <div className="dm-two mc-add">
              <button className="dm-btn dm-btn-l" onClick={() => setAdding(true)}>
                <Plus size={16} />
                加商品
              </button>
              <button className="dm-btn dm-btn-l" onClick={() => camera.current?.click()}>
                <Camera size={16} />
                拍照加商品
              </button>
            </div>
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
        {p.thumb ? (
          <img className="mc-pthumb" src={p.thumb} alt="" />
        ) : (
          <span className="dm-tile dm-c" style={tone(p.active ? TONE.yellow : TONE.gray)}>
            <Tag size={18} />
          </span>
        )}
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
  shot,
  close,
  onSaved,
}: {
  product?: Product;
  storeId: number;
  shot?: Shot | null;
  close: () => void;
  onSaved: (p: Product) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(product?.name ?? shot?.name ?? '');
  const [category, setCategory] = useState(product?.category ?? shot?.category ?? '');
  const [price, setPrice] = useState(yuan(product?.price_fen ?? shot?.price_fen ?? null));
  const [description, setDescription] = useState(product?.description ?? '');
  const [busy, setBusy] = useState(false);
  /** 这次要挂上的照片：拍商品带进来的，或编辑时「换照片」新拍的 */
  const [photo, setPhoto] = useState<{ ref: PhotoRef; thumb: string } | null>(
    shot ? { ref: shot.ref, thumb: shot.thumb } : null,
  );
  const [gallery, setGallery] = useState<{ ref: PhotoRef; thumb: string }[]>(
    (product?.gallery ?? []).flatMap((g) =>
      g.photo_id && g.thumb_id
        ? [{ ref: { photo_id: g.photo_id, thumb_id: g.thumb_id }, thumb: g.thumb ?? g.photo ?? '' }]
        : [],
    ),
  );
  const picker = useRef<HTMLInputElement>(null);
  const galleryPicker = useRef<HTMLInputElement>(null);
  const addGallery = async (files: File[]) => {
    if (!files.length) return;
    const room = 6 - gallery.length;
    if (room <= 0) return toast('轮播图最多 6 张');
    const chosen = files.slice(0, room);
    setBusy(true);
    try {
      const added: { ref: PhotoRef; thumb: string }[] = [];
      for (const file of chosen) {
        const saved = await productPhoto(file);
        added.push({ ref: { photo_id: saved.photo_id, thumb_id: saved.thumb_id }, thumb: saved.thumb });
      }
      setGallery((items) => [...items, ...added]);
      if (files.length > room) toast('轮播图最多 6 张，多的没加上');
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const retake = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const saved = await productPhoto(file);
      setPhoto({ ref: { photo_id: saved.photo_id, thumb_id: saved.thumb_id }, thumb: saved.thumb });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const shown = photo?.thumb ?? product?.thumb ?? null;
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
    const pic = photo ? { photo: photo.ref } : {};
    const galleryRefs = gallery.map((g) => g.ref);
    if (!product)
      return run(
        addProduct({ store_id: storeId, name, category, price_fen: fen, description, ...pic, gallery: galleryRefs }),
        '已加上',
      );
    run(
      editProduct(product.id, {
        name,
        category,
        ...(fen !== null ? { price_fen: fen } : {}),
        description,
        ...pic,
        gallery: galleryRefs,
      }),
      '已保存',
    );
  };
  return (
    <div className={product ? 'mc-edit' : 'dm-group mk-form'}>
      <div className="mc-pphoto">
        {shown ? <img src={shown} alt="商品照片" /> : <span>没有照片</span>}
        <button className="dm-btn dm-btn-s dm-btn-l" disabled={busy} onClick={() => picker.current?.click()}>
          <Camera size={14} />
          {shown ? '换照片' : '拍照片'}
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            retake(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <div className="mc-pgallery">
        <div className="mc-pgallery-h">
          <span>轮播图（封面之外，最多 6 张）</span>
          {gallery.length < 6 && (
            <button
              type="button"
              className="dm-btn dm-btn-s dm-btn-l"
              disabled={busy}
              onClick={() => galleryPicker.current?.click()}
            >
              <Camera size={14} />
              加一张
            </button>
          )}
          <input
            ref={galleryPicker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void addGallery(files);
            }}
          />
        </div>
        {gallery.length > 0 && (
          <div className="mc-pgallery-list">
            {gallery.map((g, i) => (
              <div key={g.ref.photo_id} className="mc-pgallery-item">
                <img src={g.thumb} alt="轮播图" />
                <button
                  type="button"
                  aria-label="删除这张轮播图"
                  disabled={busy}
                  onClick={() => setGallery((items) => items.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      {shot?.reading && <p className="mc-pnote">AI 店长在认这是什么…</p>}
      {shot && !shot.reading && shot.name && <p className="mc-pnote">AI 店长认出来的，看看对不对，改好再存</p>}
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
      <label className="mk-f">
        <span>详情描述（社区优选详情页会显示）</span>
        <textarea
          className="mk-edit"
          rows={3}
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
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
