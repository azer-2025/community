import { useState } from 'react';
import { ApiError } from '../../api/client';
import { addCoupon, type Coupon, type CouponLimits, getCoupons, stopCoupon } from '../../api/shop';
import { Badge, Card, Empty, Field, Loading, Modal, PageHead, Presence, useLoad, useToast } from '../../components';
import { md, money, shiftDay, today } from '../../money';
import { useSession } from '../../session';
import './coupons.css';

const LIVE = ['active', 'pending', 'full'];

function problemOf(
  threshold: string,
  cut: string,
  total: string,
  start: string,
  end: string,
  limits: CouponLimits,
): string {
  const t = Math.round(Number(threshold || '0') * 100);
  const c = Math.round(Number(cut || '0') * 100);
  const n = Number(total);
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  if (!Number.isFinite(t) || t < 0) return '门槛填数字，无门槛填 0';
  if (!cut.trim() || !Number.isFinite(c) || c < 1) return '填减多少';
  if (c > limits.cut_max_fen) return `一张最多减 ${limits.cut_max_fen / 100} 元`;
  if (t > 0 && c >= t) return '减的钱要比门槛少';
  if (!Number.isInteger(n) || n < 1 || n > limits.total_max) return `发 1～${limits.total_max} 张`;
  if (!(days >= 1)) return '截止日期不能早于开始日期';
  if (end < today()) return '截止日期已经过了';
  if (days > limits.days_max) return `从开始到截止最多 ${limits.days_max} 天`;
  return '';
}

export default function Coupons() {
  const { me } = useSession();
  const toast = useToast();
  const owner = me.user.role === 'owner';
  const [data, reload, error] = useLoad(getCoupons, []);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="优惠券" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }
  const { items, limits } = data;
  const live = items.filter((c) => LIVE.includes(c.state));
  const past = items.filter((c) => !LIVE.includes(c.state));
  const sum = (k: 'claimed' | 'used' | 'gmv_fen' | 'cost_fen') => items.reduce((s, c) => s + c[k], 0);

  const stop = (c: Coupon) => {
    setBusy(c.id);
    stopCoupon(c.id).then(
      () => {
        setBusy(null);
        toast('已停发，领了的照常能用到截止日');
        reload();
      },
      (e: unknown) => {
        setBusy(null);
        toast(e instanceof ApiError ? e.message : '停发没有成功', 'err');
      },
    );
  };

  return (
    <div className="page">
      <PageHead
        title="优惠券"
        sub="券的钱由店里出，居民在周边好店店铺页领，下单时自动用省钱最多的一张；营业额按实收算。"
        actions={
          owner ? (
            <button className="btn primary" onClick={() => setAdding(true)}>
              发一种券
            </button>
          ) : undefined
        }
      />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">在发的券</span>
          <strong>
            {live.length}
            <small>种</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">领了 / 用了</span>
          <strong>
            {sum('claimed')} / {sum('used')}
            <small>张</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">用券的单实收</span>
          <strong>{money(sum('gmv_fen'))}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">券花掉</span>
          <strong>{money(sum('cost_fen'))}</strong>
        </div>
      </div>

      {items.length === 0 ? (
        <Card>
          <Empty>还没有发过优惠券{owner ? '，点右上角「发一种券」发第一张。' : '。'}</Empty>
        </Card>
      ) : (
        <>
          <CouponTable title="在发的" items={live} owner={owner} busy={busy} onStop={stop} />
          {past.length > 0 && (
            <CouponTable title="已结束、已停发" items={past} owner={owner} busy={busy} onStop={stop} />
          )}
        </>
      )}

      <Presence>{adding && <CouponForm limits={limits} onClose={() => setAdding(false)} onSaved={reload} />}</Presence>
    </div>
  );
}

function CouponTable({
  title,
  items,
  owner,
  busy,
  onStop,
}: {
  title: string;
  items: Coupon[];
  owner: boolean;
  busy: number | null;
  onStop: (c: Coupon) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Card title={`${title}（${items.length}）`} pad={false} className="coupon-card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>券</th>
              <th>适用范围</th>
              <th>有效期</th>
              <th className="r">领 / 用</th>
              <th className="r">实收</th>
              <th className="r">券花掉</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id}>
                <td>
                  <b>{c.rule}</b>
                  <div className="sub">发了 {c.total} 张</div>
                </td>
                <td>{c.store}</td>
                <td>
                  {md(c.start_on)}～{md(c.end_on)}
                </td>
                <td className="r">
                  {c.claimed} / {c.used}
                  <div className="sub">
                    {c.claimed ? `用掉 ${Math.round((c.used / c.claimed) * 100)}%` : '还没人领'}
                  </div>
                </td>
                <td className="r">{money(c.gmv_fen)}</td>
                <td className="r">{money(c.cost_fen)}</td>
                <td>
                  <Badge tone={c.state === 'active' ? 'green' : c.state === 'full' ? 'orange' : 'gray'}>
                    {c.state_name}
                  </Badge>
                </td>
                <td>
                  {owner && c.status === 'active' && c.state !== 'ended' ? (
                    <button className="btn sm" disabled={busy === c.id} onClick={() => onStop(c)}>
                      {busy === c.id ? '停发中…' : '停发'}
                    </button>
                  ) : (
                    <span className="muted small">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function CouponForm({ limits, onClose, onSaved }: { limits: CouponLimits; onClose: () => void; onSaved: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const stores = me.merchant.store_list;
  const today0 = today();
  const [store, setStore] = useState<number | null>(null);
  const [threshold, setThreshold] = useState('');
  const [cut, setCut] = useState('');
  const [total, setTotal] = useState('100');
  const [start, setStart] = useState(today0);
  const [end, setEnd] = useState(shiftDay(today0, 13));
  const [busy, setBusy] = useState(false);
  const problem = problemOf(threshold, cut, total, start, end, limits);
  const t = Math.round(Number(threshold || '0') * 100);
  const c = Math.round(Number(cut || '0') * 100);
  const rule = t > 0 ? `满 ${t / 100} 减 ${c / 100}` : `无门槛减 ${c / 100}`;

  const save = () => {
    setBusy(true);
    addCoupon({
      store_id: store,
      threshold_fen: t,
      cut_fen: c,
      total: Number(total),
      start_on: start,
      end_on: end,
    }).then(
      () => {
        setBusy(false);
        toast('已发出，居民在周边好店能领了');
        onSaved();
        onClose();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '发券没有成功', 'err');
      },
    );
  };

  return (
    <Modal
      title="发一种券"
      width={560}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !!problem} onClick={save}>
            {busy ? '发出中…' : '发出'}
          </button>
        </>
      }
    >
      {stores.length > 1 && (
        <Field label="哪家门店能用">
          <select
            className="input"
            value={store ?? ''}
            onChange={(e) => setStore(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">全部门店</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="form-grid">
        <Field label="满多少元" hint="无门槛填 0">
          <input
            className="input"
            inputMode="decimal"
            placeholder="0"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <Field label="减多少元" required>
          <input
            className="input"
            inputMode="decimal"
            value={cut}
            onChange={(e) => setCut(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <Field label="发多少张" required hint={`1～${limits.total_max} 张`}>
          <input
            className="input"
            inputMode="numeric"
            value={total}
            onChange={(e) => setTotal(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="开始日期" required>
          <input className="input" type="date" min={today0} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="截止日期" required hint={`最长 ${limits.days_max} 天`}>
          <input className="input" type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      <p className={`coupon-preview${problem ? ' bad' : ''}`}>
        {problem || `${rule} · ${Number(total)} 张 · ${md(start)}～${md(end)}，券的钱由店里出`}
      </p>
    </Modal>
  );
}
