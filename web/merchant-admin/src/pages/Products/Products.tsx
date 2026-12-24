import { useState } from 'react';
import { ApiError } from '../../api/client';
import { addProduct, editProduct, getProducts, getRestock, type Product, type Restock } from '../../api/shop';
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

interface Form {
  name: string;
  category: string;
  price: string;
}

const EMPTY: Form = { name: '', category: '', price: '' };

export default function Products() {
  const { me } = useSession();
  const toast = useToast();
  const [storeId, setStoreId] = useState(me.merchant.store_list[0]?.id ?? 0);
  const [tab, setTab] = useState<Tab>('list');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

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
    setProblem('');
  };
  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({ name: p.name, category: p.category, price: p.price_fen === null ? '' : String(p.price_fen / 100) });
    setActive(p.active);
    setProblem('');
  };

  const save = () => {
    const name = form.name.trim();
    const category = form.category.trim();
    const priceFen = form.price !== '' ? Math.round(Number(form.price) * 100) : null;
    if (!name) return setProblem('商品名要填');
    if (priceFen !== null && (!Number.isFinite(priceFen) || priceFen < 0)) return setProblem('价格要填不小于 0 的数字');
    setBusy(true);
    setProblem('');
    const request =
      editing === 'new'
        ? addProduct({ store_id: storeId, name, category, price_fen: priceFen })
        : editProduct((editing as Product).id, {
            name,
            category,
            ...(priceFen === null ? {} : { price_fen: priceFen }),
            active,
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
        sub="按门店维护商品、价格和上下架；标了价格并上架的商品，居民端社区商家与周边好店会实时看到。库存够不够、要不要补货在「补货建议」里看。"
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
            <Empty>这家门店还没加商品，加几个居民才能在周边好店看到。</Empty>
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
                <button className="btn primary" disabled={busy} onClick={save}>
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
            </div>
            {editing !== 'new' && (
              <label className="switch-row product-active">
                <input
                  type="checkbox"
                  className="switch"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                在售（关掉后居民在周边好店看不到这个商品）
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
