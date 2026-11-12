import { Plus, TicketPercent } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { addCoupon, type Coupon, type CouponLimits, getCoupons, stopCoupon } from '../api/shop';
import { fen } from './board';
import { useHome } from './home';
import { SubPage } from './Layout';
import { cnToday, shiftDay } from './Report';
import { StorePicker } from './StorePicker';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
/** 「12.5」→ 1250；不是数是 NaN */
const toFen = (yuan: string) => Math.round(Number(yuan || '0') * 100);
/** 「2026-11-05」→「11月5日」 */
const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
/** 还能领、还没开始、领完了的算「在发」，排上面 */
const LIVE = ['active', 'pending', 'full'];
/** 「鲜多多生鲜（东门店）」→「东门店」 */
const short = (store: string) => store.match(/（(.+)）/)?.[1] ?? store;

/**
 * 优惠券（D-219，docs/rules/shop.md「优惠券」）：店长发满减券、停发，店员只能看。
 * 券的钱由商户出，居民在周边好店的店铺页领，下单自动用省钱最多的一张；这里看领了多少、用了多少、带来多少实收。
 */
export function Coupons({ back }: { back: () => void }) {
  const { me } = useHome();
  const owner = me.user.role === 'owner';
  const [items, setItems] = useState<Coupon[] | null>(null);
  const [limits, setLimits] = useState<CouponLimits | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    getCoupons().then(
      (d) => {
        setItems(d.items);
        setLimits(d.limits);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, []);
  const put = (c: Coupon) =>
    setItems(
      (list) => list && (list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : [c, ...list]),
    );
  const live = items?.filter((c) => LIVE.includes(c.state)) ?? [];
  const past = items?.filter((c) => !LIVE.includes(c.state)) ?? [];
  const sum = (k: 'claimed' | 'used' | 'gmv_fen' | 'cost_fen') => (items ?? []).reduce((s, c) => s + c[k], 0);
  const kpis = [
    { label: '在发的券', value: live.length, unit: '种' },
    { label: '领了 / 用了', value: `${sum('claimed')} / ${sum('used')}`, unit: '张' },
    { label: '用券的单实收', value: fen(sum('gmv_fen')), unit: '' },
    { label: '券花掉', value: fen(sum('cost_fen')), unit: '' },
  ];

  return (
    <SubPage title="优惠券" back={back}>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      <div className="mc-kpis mc-cp-kpis">
        {items
          ? kpis.map((k) => (
              <div key={k.label} className="mc-kpi">
                <small>{k.label}</small>
                <b>
                  {k.value}
                  {k.unit && <em>{k.unit}</em>}
                </b>
              </div>
            ))
          : !error && [0, 1, 2, 3].map((i) => <i key={i} className="sk mc-kpi" />)}
      </div>
      {items && limits && (
        <>
          {owner &&
            (adding ? (
              <CouponForm limits={limits} close={() => setAdding(false)} onSaved={put} />
            ) : (
              <button className="dm-btn dm-btn-l dm-full mc-add" onClick={() => setAdding(true)}>
                <Plus size={16} />
                发一种券
              </button>
            ))}
          <p className="mc-cp-tip">
            券的钱由店里出，居民在周边好店的店铺页领，下单时自动用省钱最多的一张；营业额按实收算。
            {!owner && '发券、停发要店长来。'}
          </p>
          <div className="dm-sec">
            <b>在发的</b>
            <span>{live.length} 种</span>
          </div>
          <div className="dm-group">
            {live.length === 0 && <div className="dm-empty">还没有在发的券</div>}
            {live.map((c) => (
              <CouponRow key={c.id} c={c} owner={owner} onSaved={put} />
            ))}
          </div>
          {past.length > 0 && (
            <>
              <div className="dm-sec">
                <b>已结束、已停发</b>
                <span>{past.length} 种</span>
              </div>
              <div className="dm-group">
                {past.map((c) => (
                  <CouponRow key={c.id} c={c} owner={owner} onSaved={put} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </SubPage>
  );
}

function CouponRow({ c, owner, onSaved }: { c: Coupon; owner: boolean; onSaved: (c: Coupon) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = LIVE.includes(c.state);
  const stop = () => {
    setBusy(true);
    stopCoupon(c.id)
      .then(
        (x) => {
          onSaved(x);
          toast('已停发，领了的照常能用到截止日');
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button className="dm-row" onClick={() => setOpen((v) => !v)}>
        <span className="dm-tile dm-c" style={tone(live ? TONE.red : TONE.gray)}>
          <TicketPercent size={18} />
        </span>
        <span className="dm-tx">
          <b>{c.rule}</b>
          <small>
            {short(c.store)} · 到 {md(c.end_on)}
          </small>
        </span>
        <span className="mc-cp-r">
          <span className={`mc-badge${c.state === 'active' ? '' : ' off'}`}>{c.state_name}</span>
          <small>
            领 {c.claimed}/{c.total} · 用 {c.used}
          </small>
        </span>
      </button>
      {open && (
        <div className="mc-edit">
          <p className="mc-cp-when">
            {c.store} · {md(c.start_on)}～{md(c.end_on)}
          </p>
          <div className="mc-cp-nums">
            <span>
              <small>发了</small>
              <b>{c.total} 张</b>
            </span>
            <span>
              <small>领了</small>
              <b>{c.claimed} 张</b>
            </span>
            <span>
              <small>用了</small>
              <b>{c.used} 张</b>
            </span>
            <span>
              <small>用券的单实收</small>
              <b>{fen(c.gmv_fen)}</b>
            </span>
            <span>
              <small>券花掉</small>
              <b>{fen(c.cost_fen)}</b>
            </span>
            <span>
              <small>领了的用掉</small>
              <b>{c.claimed ? `${Math.round((c.used / c.claimed) * 100)}%` : '—'}</b>
            </span>
          </div>
          {owner && c.status === 'active' && c.state !== 'ended' && (
            <button className="dm-btn dm-btn-l dm-full mc-cp-stop" disabled={busy} onClick={stop}>
              停发（领了的照常能用）
            </button>
          )}
        </div>
      )}
    </>
  );
}

function CouponForm({
  limits,
  close,
  onSaved,
}: {
  limits: CouponLimits;
  close: () => void;
  onSaved: (c: Coupon) => void;
}) {
  const { me } = useHome();
  const toast = useToast();
  const stores = me.merchant.store_list;
  const today = cnToday();
  const [store, setStore] = useState<number | null>(null);
  const [threshold, setThreshold] = useState('');
  const [cut, setCut] = useState('');
  const [total, setTotal] = useState('100');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(shiftDay(today, 13));
  const [busy, setBusy] = useState(false);
  const t = toFen(threshold);
  const c = toFen(cut);
  const n = Number(total);
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  const problem = (() => {
    if (!Number.isFinite(t) || t < 0) return '门槛填数字，无门槛填 0';
    if (!cut.trim() || !Number.isFinite(c) || c < 1) return '填减多少';
    if (c > limits.cut_max_fen) return `一张最多减 ${limits.cut_max_fen / 100} 元`;
    if (t > 0 && c >= t) return '减的钱要比门槛少';
    if (!Number.isInteger(n) || n < 1 || n > limits.total_max) return `发 1～${limits.total_max} 张`;
    if (!(days >= 1)) return '截止日期不能早于开始日期';
    if (end < today) return '截止日期已经过了';
    if (days > limits.days_max) return `从开始到截止最多 ${limits.days_max} 天`;
    return '';
  })();
  const rule = t > 0 ? `满 ${t / 100} 减 ${c / 100}` : `无门槛减 ${c / 100}`;
  const save = () => {
    setBusy(true);
    addCoupon({ store_id: store, threshold_fen: t, cut_fen: c, total: n, start_on: start, end_on: end })
      .then(
        (x) => {
          onSaved(x);
          close();
          toast('已发出，居民在周边好店能领了');
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="dm-group mk-form">
      {stores.length > 1 && (
        <div className="mk-f">
          <span>哪家门店能用</span>
          <StorePicker stores={stores} value={store} onChange={setStore} />
        </div>
      )}
      <div className="mc-cp-two">
        <label className="mk-f">
          <span>满多少元（无门槛填 0）</span>
          <input
            className="mk-edit"
            value={threshold}
            inputMode="decimal"
            placeholder="0"
            onChange={(e) => setThreshold(e.target.value)}
          />
        </label>
        <label className="mk-f">
          <span>减多少元</span>
          <input className="mk-edit" value={cut} inputMode="decimal" onChange={(e) => setCut(e.target.value)} />
        </label>
      </div>
      <label className="mk-f">
        <span>发多少张</span>
        <input className="mk-edit" value={total} inputMode="numeric" onChange={(e) => setTotal(e.target.value)} />
      </label>
      <div className="mc-cp-two">
        <label className="mk-f">
          <span>开始</span>
          <input className="mk-edit" type="date" value={start} min={today} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="mk-f">
          <span>截止</span>
          <input className="mk-edit" type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <p className={`mc-cp-preview${problem ? ' bad' : ''}`}>
        {problem || `${rule} · ${n} 张 · ${md(start)}～${md(end)}，券的钱由店里出`}
      </p>
      <div className="dm-two">
        <button className="dm-btn dm-btn-l" onClick={close}>
          取消
        </button>
        <button className="dm-btn" disabled={busy || !!problem} onClick={save}>
          发出
        </button>
      </div>
    </div>
  );
}
