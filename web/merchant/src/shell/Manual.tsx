import { Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getMeta, type MarketingMeta } from '../api/marketing';
import { getManual, putManual } from '../api/shop';
import { useHome } from './home';
import { SubPage } from './Layout';
import { cnToday, shiftDay } from './Report';
import { StorePicker } from './StorePicker';
import { useToast } from './ui';
import './biz.css';

interface Row {
  key: number;
  name: string;
  quantity: string;
  amount: string;
  stock: string;
}

let rowSeq = 0;
const blank = (): Row => ({ key: ++rowSeq, name: '', quantity: '', amount: '', stock: '' });
const toFen = (yuan: string) => Math.round(Number(yuan || 0) * 100);
const DAYS_BACK = 31; // docs/rules/shop.md「销售数据来源」：最多补录 31 天以前的

/**
 * 手工录销售（B5-51）：没有收银系统的商户按天录营业额、笔数；卖了哪些、还剩多少可以不填，填了日报的爆品、
 * 补货建议就能用上。同一天再录一次覆盖上次的（docs/rules/shop.md「销售数据来源」）。店长才能用。
 */
export function Manual({ back }: { back: () => void }) {
  const { me } = useHome();
  const toast = useToast();
  const nav = useNavigate();
  const stores = me.merchant.store_list;
  const today = cnToday();
  const [storeId, setStoreId] = useState<number>(stores[0]?.id ?? 0);
  const [day, setDay] = useState(shiftDay(today, -1));
  const [revenue, setRevenue] = useState('');
  const [orders, setOrders] = useState('');
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [had, setHad] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<MarketingMeta | null>(null);

  useEffect(() => {
    getMeta().then(setMeta, () => setMeta(null)); // 商品名只是输入提示，读不到不影响录
  }, []);
  useEffect(() => {
    let live = true;
    setError('');
    getManual(storeId, day).then(
      (m) => {
        if (!live) return;
        setHad(!!m);
        setRevenue(m ? String(m.revenue_fen / 100) : '');
        setOrders(m ? String(m.orders) : '');
        setRows(
          m?.items.length
            ? m.items.map((x) => ({
                key: ++rowSeq,
                name: x.name,
                quantity: String(x.quantity),
                amount: String(x.amount_fen / 100),
                stock: x.stock === null ? '' : String(x.stock),
              }))
            : [blank()],
        );
      },
      (e) => live && setError(e instanceof ApiError ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [storeId, day]);

  const set = (key: number, field: keyof Row, value: string) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  const filled = rows.filter((r) => r.name.trim());
  const ready = revenue !== '' && orders !== '';
  const save = () => {
    setBusy(true);
    putManual({
      store_id: storeId,
      day,
      revenue_fen: toFen(revenue),
      orders: Number(orders),
      items: filled.map((r) => ({
        name: r.name.trim(),
        quantity: Number(r.quantity || 0),
        amount_fen: toFen(r.amount),
        stock: r.stock === '' ? null : Number(r.stock),
      })),
    }).then(
      () => {
        setBusy(false);
        setHad(true);
        toast(had ? '改好了，日报按新的算' : '录好了，日报会算进去');
      },
      (e) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };
  const names = [...new Set(meta?.products.filter((p) => p.store_id === storeId).map((p) => p.name) ?? [])];

  return (
    <SubPage title="手工录销售" back={back}>
      <p className="mc-note">
        没有收银系统也能出日报：每天录一下营业额和笔数。卖了哪些、还剩多少可以不填，填了就有爆品和补货建议。
      </p>
      <StorePicker stores={stores} value={storeId} onChange={(id) => id && setStoreId(id)} all={false} />
      {error && <div className="dm-banner">没读出来：{error}</div>}
      <div className="dm-group mk-form">
        <label className="mk-f">
          <span>哪一天{had && '（录过，改了会覆盖）'}</span>
          <input
            className="mm-inp"
            type="date"
            value={day}
            min={shiftDay(today, -DAYS_BACK)}
            max={today}
            onChange={(e) => e.target.value && setDay(e.target.value)}
          />
        </label>
        <div className="mk-f mm-two">
          <label>
            <span>营业额（元）</span>
            <input
              className="mm-inp"
              inputMode="decimal"
              value={revenue}
              onChange={(e) => setRevenue(e.target.value.replace(/[^\d.]/g, ''))}
              placeholder="如 1280.5"
            />
          </label>
          <label>
            <span>笔数</span>
            <input
              className="mm-inp"
              inputMode="numeric"
              value={orders}
              onChange={(e) => setOrders(e.target.value.replace(/\D/g, ''))}
              placeholder="如 96"
            />
          </label>
        </div>
      </div>

      <div className="dm-sec">
        <b>卖了哪些</b>
        <span>可以不填</span>
      </div>
      <datalist id="mm-names">
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="dm-group mm-rows">
        {rows.map((r) => (
          <div key={r.key} className="mm-row">
            <input
              className="mm-inp mm-name"
              list="mm-names"
              value={r.name}
              onChange={(e) => set(r.key, 'name', e.target.value)}
              placeholder="商品"
              maxLength={80}
            />
            <input
              className="mm-inp"
              inputMode="numeric"
              value={r.quantity}
              onChange={(e) => set(r.key, 'quantity', e.target.value.replace(/\D/g, ''))}
              placeholder="销量"
            />
            <input
              className="mm-inp"
              inputMode="decimal"
              value={r.amount}
              onChange={(e) => set(r.key, 'amount', e.target.value.replace(/[^\d.]/g, ''))}
              placeholder="金额"
            />
            <input
              className="mm-inp"
              inputMode="numeric"
              value={r.stock}
              onChange={(e) => set(r.key, 'stock', e.target.value.replace(/\D/g, ''))}
              placeholder="还剩"
            />
            <button
              aria-label="删掉这一行"
              className="mm-del"
              onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [blank()]))}
            >
              <Minus size={16} />
            </button>
          </div>
        ))}
        <button className="mm-add" onClick={() => setRows((rs) => [...rs, blank()])}>
          <Plus size={16} />
          再加一样
        </button>
      </div>
      <div className="mc-asks">
        <button className="dm-btn dm-btn-l" onClick={() => nav('/report')}>
          看日报
        </button>
        <button className="dm-btn" onClick={save} disabled={!ready || busy}>
          {busy ? '保存中…' : had ? '保存修改' : '保存'}
        </button>
      </div>
    </SubPage>
  );
}
