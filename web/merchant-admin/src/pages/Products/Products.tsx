import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import {
  addProduct,
  editProduct,
  getProducts,
  getRestock,
  type PhotoRef,
  type Product,
  productPhoto,
  type Restock,
} from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import {
  Badge,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  useLoad,
  useToast,
} from '../../components';
import { money } from '../../money';
import { useSession } from '../../session';
import './products.css';

type Tab = 'list' | 'restock';

const GALLERY_MAX = 6;

interface Form {
  name: string;
  category: string;
  price: string;
  description: string;
}

interface DraftPhoto {
  ref: PhotoRef;
  preview: string;
}

const EMPTY: Form = { name: '', category: '', price: '', description: '' };

export default function Products() {
  const { me } = useSession();
  const toast = useToast();
  const [storeId, setStoreId] = useState(me.merchant.store_list[0]?.id ?? 0);
  const [tab, setTab] = useState<Tab>('list');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [active, setActive] = useState(true);
  const [cover, setCover] = useState<DraftPhoto | null>(null);
  const [gallery, setGallery] = useState<DraftPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const coverInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  const [products, reloadProducts, productError] = useLoad(() => getProducts(storeId), [storeId]);
  const [restock, reloadRestock, restockError] = useLoad(() => getRestock(storeId), [storeId]);
  useShopLive(() => {
    reloadProducts();
    reloadRestock();
  });

  const openNew = () => {
    setEditing('new');
    setForm(EMPTY);
    setActive(true);
    setCover(null);
    setGallery([]);
    setProblem('');
  };
  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      category: p.category,
      price: p.price_fen === null ? '' : String(p.price_fen / 100),
      description: p.description,
    });
    setActive(p.active);
    setCover(
      p.photo_id && p.thumb_id
        ? { ref: { photo_id: p.photo_id, thumb_id: p.thumb_id }, preview: p.thumb ?? p.photo ?? '' }
        : null,
    );
    setGallery(
      p.gallery.flatMap((g) =>
        g.photo_id && g.thumb_id
          ? [{ ref: { photo_id: g.photo_id, thumb_id: g.thumb_id }, preview: g.thumb ?? g.photo ?? '' }]
          : [],
      ),
    );
    setProblem('');
  };

  const addPhotos = async (files: File[], target: 'cover' | 'gallery') => {
    if (!files.length || uploading) return;
    setUploading(true);
    setProblem('');
    try {
      if (target === 'cover') {
        const saved = await productPhoto(files[0]);
        setCover({ ref: { photo_id: saved.photo_id, thumb_id: saved.thumb_id }, preview: saved.thumb });
      } else {
        const room = GALLERY_MAX - gallery.length;
        if (room <= 0) {
          setProblem(`轮播图最多 ${GALLERY_MAX} 张`);
          return;
        }
        const chosen = files.slice(0, room);
        if (files.length > room) setProblem(`轮播图最多 ${GALLERY_MAX} 张，多的没加`);
        const added: DraftPhoto[] = [];
        for (const file of chosen) {
          const saved = await productPhoto(file);
          added.push({
            ref: { photo_id: saved.photo_id, thumb_id: saved.thumb_id },
            preview: saved.thumb,
          });
        }
        setGallery((items) => [...items, ...added]);
      }
    } catch (e: unknown) {
      setProblem(e instanceof ApiError ? e.message : '照片没传上去');
    } finally {
      setUploading(false);
    }
  };

  const save = () => {
    if (uploading) return setProblem('照片还在上传，等一下再保存');
    const name = form.name.trim();
    const category = form.category.trim();
    const description = form.description.trim();
    const priceFen = form.price !== '' ? Math.round(Number(form.price) * 100) : null;
    if (!name) return setProblem('商品名要填');
    if (priceFen !== null && (!Number.isFinite(priceFen) || priceFen < 0)) return setProblem('价格要填不小于 0 的数字');
    setBusy(true);
    setProblem('');
    const photo = cover ? { photo: cover.ref } : {};
    const galleryRefs = gallery.map((g) => g.ref);
    const request =
      editing === 'new'
        ? addProduct({
            store_id: storeId,
            name,
            category,
            price_fen: priceFen,
            description,
            ...photo,
            gallery: galleryRefs,
          })
        : editProduct((editing as Product).id, {
            name,
            category,
            ...(priceFen === null ? {} : { price_fen: priceFen }),
            active,
            description,
            ...photo,
            gallery: galleryRefs,
          });
    request.then(
      () => {
        setBusy(false);
        setEditing(null);
        toast(editing === 'new' ? '商品加好了' : '商品已保存');
        reloadProducts();
        reloadRestock();
      },
      (e: unknown) => {
        setBusy(false);
        setProblem(e instanceof ApiError ? e.message : '没有保存成功');
      },
    );
  };

  const toggle = (p: Product) => {
    editProduct(p.id, { active: !p.active }).then(
      () => {
        toast(p.active ? '已下架' : '已上架');
        reloadProducts();
      },
      (e: unknown) => toast(e instanceof ApiError ? e.message : '操作没有成功', 'err'),
    );
  };

  if (!products || !restock) {
    if (productError || restockError)
      return (
        <div className="page">
          <PageHead title="商品库存" />
          <Empty>
            {productError || restockError}{' '}
            <button
              className="btn sm"
              onClick={() => {
                reloadProducts();
                reloadRestock();
              }}
            >
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  return (
    <div className="page">
      <PageHead
        title="商品库存"
        sub="按门店维护商品、价格、上下架、封面、轮播图和详情描述；标了价格并上架的商品，居民端社区优选和周边好店会实时看到。库存够不够、要不要补货在「补货建议」里看。"
        actions={
          <>
            {me.merchant.store_list.length > 1 && (
              <select className="input sm" value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
                {me.merchant.store_list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <button className="btn primary" onClick={openNew}>
              加商品
            </button>
          </>
        }
      />

      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'list', label: `商品 ${products.length}` },
            { value: 'restock', label: '补货建议' },
          ]}
        />
      </div>

      {tab === 'list' ? (
        <Card pad={false}>
          {products.length === 0 ? (
            <Empty>这家门店还没加商品，加几个居民才能在社区优选和周边好店看到。</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>商品</th>
                    <th>分类</th>
                    <th>价格</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id} className={p.active ? '' : 'row-off'}>
                      <td>
                        <div className="product-cell">
                          {p.thumb ? <img src={p.thumb} alt="" /> : <span className="product-noimg">无图</span>}
                          <b>{p.name}</b>
                        </div>
                      </td>
                      <td>{p.category || <span className="muted">—</span>}</td>
                      <td>{p.price_fen === null ? <span className="muted">未定价</span> : money(p.price_fen)}</td>
                      <td>
                        <Badge tone={p.active ? 'green' : 'gray'}>{p.active ? '在售' : '已下架'}</Badge>
                      </td>
                      <td className="product-actions">
                        <button className="btn sm" onClick={() => openEdit(p)}>
                          编辑
                        </button>
                        <button className="btn sm" onClick={() => toggle(p)}>
                          {p.active ? '下架' : '上架'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <RestockList groups={restock} />
      )}

      <Presence>
        {editing && (
          <Modal
            title={editing === 'new' ? '加商品' : '编辑商品'}
            onClose={() => setEditing(null)}
            footer={
              <>
                <button className="btn" onClick={() => setEditing(null)}>
                  取消
                </button>
                <button className="btn primary" disabled={busy || uploading} onClick={save}>
                  {busy ? '保存中…' : '保存'}
                </button>
              </>
            }
          >
            {problem && <div className="form-error">{problem}</div>}
            <div className="form-grid">
              <Field label="商品名" required>
                <input
                  className="input"
                  maxLength={40}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label="分类" hint="如 饮料、零食、面点、水果">
                <input
                  className="input"
                  maxLength={20}
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                />
              </Field>
              <Field label="价格（元）" hint="留空表示还没定价">
                <input
                  className="input"
                  inputMode="decimal"
                  placeholder="如 12.5"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value.replace(/[^\d.]/g, '') })}
                />
              </Field>
              <Field label="详情描述" hint="社区优选详情页会显示，最多 1000 字" wide>
                <textarea
                  className="input"
                  rows={4}
                  maxLength={1000}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </Field>
            </div>
            <div className="product-photo-editor">
              <div className="product-photo-label">商品照片（封面和轮播图；居民在社区优选详情页看到）</div>
              <div className="product-photo-grid">
                <div className="product-photo-block">
                  <div className="product-photo-preview">
                    {cover ? <img src={cover.preview} alt="" /> : <span>还没有封面</span>}
                  </div>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={uploading || busy}
                    onClick={() => coverInput.current?.click()}
                  >
                    {cover ? '换封面' : '上传封面'}
                  </button>
                </div>
                <div className="product-gallery-block">
                  <div className="product-gallery-list">
                    {gallery.map((g, i) => (
                      <div key={g.ref.photo_id} className="product-gallery-item">
                        <img src={g.preview} alt="" />
                        <button
                          type="button"
                          aria-label="删除这张轮播图"
                          disabled={uploading || busy}
                          onClick={() => setGallery((items) => items.filter((_, j) => j !== i))}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    {gallery.length < GALLERY_MAX && (
                      <button
                        type="button"
                        className="product-gallery-add"
                        aria-label="加一张轮播图"
                        disabled={uploading || busy}
                        onClick={() => galleryInput.current?.click()}
                      >
                        +
                      </button>
                    )}
                  </div>
                  <div className="product-gallery-count">
                    轮播图 {gallery.length}/{GALLERY_MAX} 张{uploading && ' · 上传中…'}
                  </div>
                </div>
              </div>
            </div>
            <input
              ref={coverInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void addPhotos(files, 'cover');
              }}
            />
            <input
              ref={galleryInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void addPhotos(files, 'gallery');
              }}
            />
            {editing !== 'new' && (
              <label className="switch-row product-active">
                <input
                  type="checkbox"
                  className="switch"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                在售（关掉后居民在周边好店和社区优选看不到这个商品）
              </label>
            )}
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function RestockList({ groups }: { groups: Restock[] }) {
  if (groups.length === 0 || groups.every((g) => !g.has_stock)) {
    return (
      <Card>
        <Empty>还没有库存数据。先在「销售数据」里导入或手工录一天的销售，系统会按每天的销量给出补货建议。</Empty>
      </Card>
    );
  }
  return (
    <div className="restock-groups">
      {groups.map((g) => (
        <Card key={g.store_id} title={`${g.store} · 补货建议`} pad={false}>
          {!g.has_stock ? (
            <Empty>这家门店还没有库存数据</Empty>
          ) : g.items.length === 0 ? (
            <Empty>现在没有需要补货的商品</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>商品</th>
                    <th className="r">当前库存</th>
                    <th className="r">日均卖出</th>
                    <th className="r">还能卖</th>
                    <th className="r">建议补货</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((i) => (
                    <tr key={i.product_id}>
                      <td>{i.name}</td>
                      <td className="r">{i.stock}</td>
                      <td className="r">{i.daily}</td>
                      <td className="r">{i.cover_days === null ? '—' : `${i.cover_days} 天`}</td>
                      <td className="r">
                        <b>{i.need ? i.suggest : '—'}</b>
                      </td>
                      <td>
                        <Badge tone={i.need ? 'orange' : 'green'}>{i.need ? '该补货' : '够卖'}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
