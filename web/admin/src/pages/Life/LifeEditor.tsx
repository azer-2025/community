import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '../../api/client';
import type { LifeMeta, PriceRow, ProviderDetail, ProviderStatus, WorkerRow } from '../../api/life';
import { ActionBar, Badge, Card, Field, Loading, PageHead, useLoad, useToast } from '../../components';
import { STATUS_TONE } from './status';

interface Form {
  name: string;
  short_name: string;
  credit_code: string;
  license_expires: string;
  owner_name: string;
  owner_phone: string;
  service_phone: string;
  categories: string[];
  insurance: string;
  contract_from: string;
  contract_to: string;
  settle_percent: string;
  workers: WorkerRow[];
  prices: (Omit<PriceRow, 'price_fen'> & { price: string })[];
}

const BLANK: Form = {
  name: '',
  short_name: '',
  credit_code: '',
  license_expires: '',
  owner_name: '',
  owner_phone: '',
  service_phone: '',
  categories: [],
  insurance: '',
  contract_from: '',
  contract_to: '',
  settle_percent: '',
  workers: [],
  prices: [],
};

const NEW_WORKER: WorkerRow = { name: '', phone: '', cert: '', cert_expires: '', active: true };

function fromDetail(d: ProviderDetail): Form {
  return {
    name: d.name,
    short_name: d.short_name,
    credit_code: d.credit_code,
    license_expires: d.license_expires ?? '',
    owner_name: d.owner_name,
    owner_phone: d.owner_phone,
    service_phone: d.service_phone,
    categories: d.categories,
    insurance: d.insurance,
    contract_from: d.contract_from ?? '',
    contract_to: d.contract_to ?? '',
    settle_percent: d.settle_permille == null ? '' : String(d.settle_permille / 10),
    workers: d.worker_list.map((w) => ({
      name: w.name,
      phone: w.phone,
      cert: w.certs[0]?.name ?? '',
      cert_expires: w.certs[0]?.expires ?? '',
      active: w.active,
    })),
    prices: d.price_list.map(({ price_fen, pricing: _p, unit: _u, ...rest }) => ({
      ...rest,
      price: String(price_fen / 100),
    })),
  };
}

function toBody(f: Form) {
  const orNull = (v: string) => v || null;
  return {
    ...f,
    license_expires: orNull(f.license_expires),
    contract_from: orNull(f.contract_from),
    contract_to: orNull(f.contract_to),
    settle_permille: f.settle_percent === '' ? null : Math.round(Number(f.settle_percent) * 10),
    workers: f.workers.map((w) => ({ ...w, cert_expires: orNull(w.cert_expires) })),
    prices: f.prices.map(({ price, ...rest }) => ({ ...rest, price_fen: Math.round(Number(price) * 100) })),
  };
}

/** 一家服务商的资料、服务人员、价目（docs/life.md 第 3、4 节），以及审核上架、暂停、恢复、终止。 */
export default function LifeEditor({ meta, id, onBack }: { meta: LifeMeta; id: number | null; onBack: () => void }) {
  const [detail, setDetail] = useState<ProviderDetail | null>(null);
  const [form, setForm] = useState<Form | null>(id ? null : BLANK);
  useLoad(async () => {
    if (!id) return;
    const d = await api<ProviderDetail>(`/api/life/providers/${id}`);
    setDetail(d);
    setForm(fromDetail(d));
  }, [id]);
  if (!form) return <Loading />;
  return <Editor meta={meta} detail={detail} initial={form} onBack={onBack} onSaved={setDetail} />;
}

function Editor({
  meta,
  detail,
  initial,
  onBack,
  onSaved,
}: {
  meta: LifeMeta;
  detail: ProviderDetail | null;
  initial: Form;
  onBack: () => void;
  onSaved: (d: ProviderDetail) => void;
}) {
  const toast = useToast();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const items = Object.entries(meta.catalog).flatMap(([cat, list]) =>
    f.categories.includes(cat) ? list.map((i) => ({ ...i, cat })) : [],
  );
  const pricingOf = (item: string) => items.find((i) => i.item === item)?.pricing ?? '';
  const ended = detail?.status === '终止';

  const save = async () => {
    setBusy(true);
    try {
      const d = await api<ProviderDetail>(detail ? `/api/life/providers/${detail.id}` : '/api/life/providers', {
        method: detail ? 'PUT' : 'POST',
        json: toBody(f),
      });
      toast(detail ? '已保存' : `已新建 ${d.code}，状态「待审核」`);
      if (detail) onSaved(d);
      else onBack();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const move = async (to: ProviderStatus) => {
    if (!detail) return;
    setBusy(true);
    try {
      const d = await api<ProviderDetail>(`/api/life/providers/${detail.id}/status`, { method: 'POST', json: { to } });
      onSaved(d);
      toast(`已改为「${d.status}」`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const ACTION: Record<ProviderStatus, string> = { 待审核: '', 合作中: '', 暂停: '暂停合作', 终止: '终止合作' };
  const nextLabel = (to: ProviderStatus) =>
    to === '合作中' ? (detail?.status === '待审核' ? '审核通过，上架' : '恢复合作') : ACTION[to];

  return (
    <div className="page life-edit">
      <button className="link back" onClick={onBack}>
        <ArrowLeft size={15} />
        返回服务商列表
      </button>
      <PageHead
        title={detail ? `${detail.code} ${detail.short_name}` : '新建服务商'}
        sub={
          detail ? (
            <Badge tone={STATUS_TONE[detail.status]} dot>
              {detail.status}
            </Badge>
          ) : (
            '录好后是「待审核」，审核通过才在居民端显示'
          )
        }
        actions={
          detail &&
          meta.status[detail.status].next.map((to) => (
            <button
              key={to}
              className={`btn${to === '合作中' ? ' primary' : to === '终止' ? ' danger' : ''}`}
              onClick={() => move(to)}
              disabled={busy}
            >
              {nextLabel(to)}
            </button>
          ))
        }
      />

      <Card title="基本资料">
        <div className="form-grid three">
          <Field label="名称" required hint="和营业执照一致">
            <input className="input" maxLength={60} value={f.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="简称" required hint={`居民端显示，不超过 ${meta.short_name_max} 个字`}>
            <input
              className="input"
              maxLength={meta.short_name_max}
              value={f.short_name}
              onChange={(e) => set('short_name', e.target.value)}
            />
          </Field>
          <Field label="统一社会信用代码" required>
            <input
              className="input mono"
              maxLength={18}
              value={f.credit_code}
              onChange={(e) => set('credit_code', e.target.value.toUpperCase().replace(/\s/g, ''))}
            />
          </Field>
          <Field label="负责人" required hint="物业联系用，居民端不显示">
            <input
              className="input"
              maxLength={40}
              value={f.owner_name}
              onChange={(e) => set('owner_name', e.target.value)}
            />
          </Field>
          <Field label="负责人手机" required>
            <input
              className="input"
              maxLength={11}
              value={f.owner_phone}
              onChange={(e) => set('owner_phone', e.target.value)}
            />
          </Field>
          <Field label="客服电话" required hint="居民在订单里「联系服务商」拨这个">
            <input
              className="input"
              maxLength={20}
              value={f.service_phone}
              onChange={(e) => set('service_phone', e.target.value)}
            />
          </Field>
          <Field label="营业执照有效期至">
            <input
              className="input"
              type="date"
              value={f.license_expires}
              onChange={(e) => set('license_expires', e.target.value)}
            />
          </Field>
          <Field label="保险" hint="保单号和到期日；没有的写「无」">
            <input
              className="input"
              maxLength={100}
              value={f.insurance}
              onChange={(e) => set('insurance', e.target.value)}
            />
          </Field>
          <span />
          <Field label="协议签约日">
            <input
              className="input"
              type="date"
              value={f.contract_from}
              onChange={(e) => set('contract_from', e.target.value)}
            />
          </Field>
          <Field label="协议到期日">
            <input
              className="input"
              type="date"
              value={f.contract_to}
              onChange={(e) => set('contract_to', e.target.value)}
            />
          </Field>
          <Field label="平台结算比例（%）" hint="以合作协议为准">
            <input
              className="input"
              inputMode="decimal"
              value={f.settle_percent}
              onChange={(e) => set('settle_percent', e.target.value)}
            />
          </Field>
        </div>
        <div className="field">
          <span className="field-label">
            服务大类
            <em className="field-req" title="必填">
              *
            </em>
          </span>
          <div className="chips">
            {Object.keys(meta.catalog).map((c) => {
              const on = f.categories.includes(c);
              return (
                <button
                  type="button"
                  key={c}
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => set('categories', on ? f.categories.filter((x) => x !== c) : [...f.categories, c])}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      <Card
        title="服务人员"
        extra={<span className="muted small">做{meta.needs_worker.join('、')}的至少登记 1 人才能上架</span>}
      >
        <Rows
          empty="还没有登记服务人员"
          head={['姓名', '手机号', '证书', '证书到期', '在岗', '']}
          rows={f.workers.map((w, i) => {
            const put = (patch: Partial<WorkerRow>) =>
              set(
                'workers',
                f.workers.map((x, j) => (j === i ? { ...x, ...patch } : x)),
              );
            return [
              <input
                key="n"
                className="input"
                maxLength={40}
                value={w.name}
                onChange={(e) => put({ name: e.target.value })}
              />,
              <input
                key="p"
                className="input"
                maxLength={11}
                value={w.phone}
                onChange={(e) => put({ phone: e.target.value })}
              />,
              <input
                key="c"
                className="input"
                maxLength={40}
                placeholder="如：健康证"
                value={w.cert}
                onChange={(e) => put({ cert: e.target.value })}
              />,
              <input
                key="d"
                className="input"
                type="date"
                value={w.cert_expires}
                onChange={(e) => put({ cert_expires: e.target.value })}
              />,
              <input
                key="a"
                type="checkbox"
                aria-label="在岗"
                checked={w.active}
                onChange={(e) => put({ active: e.target.checked })}
              />,
              <RemoveBtn
                key="x"
                onClick={() =>
                  set(
                    'workers',
                    f.workers.filter((_, j) => j !== i),
                  )
                }
              />,
            ];
          })}
          onAdd={() => set('workers', [...f.workers, { ...NEW_WORKER }])}
          addLabel="加一名服务人员"
        />
      </Card>

      <Card
        title="价目"
        extra={<span className="muted small">只能选上面勾选的大类里的项目；计价方式按项目自动带出</span>}
      >
        <Rows
          empty={f.categories.length ? '还没有价目' : '先在上面勾选服务大类'}
          head={['服务项目', '单价（元）', '档位', '起步', '包含', '预计时长（分钟）', '']}
          rows={f.prices.map((p, i) => {
            const put = (patch: Partial<Form['prices'][number]>) =>
              set(
                'prices',
                f.prices.map((x, j) => (j === i ? { ...x, ...patch } : x)),
              );
            const pricing = pricingOf(p.item);
            return [
              <select key="i" className="input" value={p.item} onChange={(e) => put({ item: e.target.value })}>
                <option value="">选择项目</option>
                {items.map((x) => (
                  <option key={x.item} value={x.item}>
                    {x.cat} · {x.item}
                  </option>
                ))}
              </select>,
              <div key="p" className="life-price">
                <input
                  className="input"
                  inputMode="decimal"
                  value={p.price}
                  onChange={(e) => put({ price: e.target.value })}
                />
                <small>{pricing ? meta.pricing[pricing] : ''}</small>
              </div>,
              <input
                key="t"
                className="input"
                maxLength={20}
                disabled={pricing !== '按次'}
                placeholder={pricing === '按次' ? '如：小型面包车' : '按次才填'}
                value={p.tier}
                onChange={(e) => put({ tier: e.target.value })}
              />,
              <input
                key="m"
                className="input"
                maxLength={40}
                placeholder="如：2 小时起"
                value={p.minimum}
                onChange={(e) => put({ minimum: e.target.value })}
              />,
              <input
                key="c"
                className="input"
                maxLength={200}
                value={p.includes}
                onChange={(e) => put({ includes: e.target.value })}
              />,
              <input
                key="d"
                className="input"
                inputMode="numeric"
                value={p.duration_minutes}
                onChange={(e) => put({ duration_minutes: Number(e.target.value.replace(/\D/g, '')) || 0 })}
              />,
              <RemoveBtn
                key="x"
                onClick={() =>
                  set(
                    'prices',
                    f.prices.filter((_, j) => j !== i),
                  )
                }
              />,
            ];
          })}
          onAdd={() =>
            set('prices', [
              ...f.prices,
              {
                item: '',
                price: '',
                tier: '',
                minimum: '',
                includes: '',
                excludes: '',
                duration_minutes: 60,
                note: '',
              },
            ])
          }
          addLabel="加一行价目"
          disabled={!f.categories.length}
        />
      </Card>

      {!ended && (
        <ActionBar
          note={detail ? '改价只影响以后的新订单' : '保存后状态是「待审核」，在本页点「审核通过，上架」后居民端才显示'}
        >
          <button className="btn" onClick={onBack} disabled={busy}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </ActionBar>
      )}
    </div>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon-btn" aria-label="删掉这一行" title="删掉这一行" onClick={onClick}>
      <Trash2 size={15} />
    </button>
  );
}

/** 可增删的表格：服务人员、价目共用。 */
function Rows({
  head,
  rows,
  empty,
  onAdd,
  addLabel,
  disabled,
}: {
  head: string[];
  rows: ReactNode[][];
  empty: string;
  onAdd: () => void;
  addLabel: string;
  disabled?: boolean;
}) {
  return (
    <>
      {rows.length === 0 ? (
        <p className="muted life-empty">{empty}</p>
      ) : (
        <div className="life-rows">
          <table className="table">
            <thead>
              <tr>
                {head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 编辑中的行还没有编号，按位置增删
                <tr key={i}>
                  {cells.map((cell, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 列是固定的
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className="btn life-add" onClick={onAdd} disabled={disabled}>
        <Plus size={15} />
        {addLabel}
      </button>
    </>
  );
}
