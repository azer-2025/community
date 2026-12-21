import { Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, NavBar, useToast } from '../../../components';
import { AppleDatePicker } from '../../../components/ApplePickers';
import { today, yuan } from '../api';
import { confirmAllocation, type MealContext, type MealDraft } from '../meal-api';
import '../meal-review.css';

type Row = { id: number; name: string; amount: string; item: string };
const toText = (value?: number | null) => (value == null ? '' : String(value / 100));
function asFen(v: string) {
  if (!/^(?:\d{1,6}(?:\.\d{0,2})?|\.\d{1,2})$/.test(v)) return Number.NaN;
  const [whole, decimal = ''] = v.split('.');
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
}

export default function MealReview({
  meal,
  draft,
  retake,
}: {
  meal: MealContext;
  draft: MealDraft | null;
  retake: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [request] = useState(
    () => crypto.randomUUID?.() ?? `meal-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [total, setTotal] = useState(toText(draft?.result.amount_fen));
  const [merchant, setMerchant] = useState(draft?.result.merchant ?? '');
  const [day, setDay] = useState(draft?.result.spent_on ?? today());
  const next = useRef(0);
  const empty = (): Row => ({ id: next.current++, name: '', amount: '', item: '' });
  const [lines, setLines] = useState<Row[]>(() =>
    draft?.result.lines.length
      ? draft.result.lines.map((r) => ({
          id: next.current++,
          name: r.name,
          amount: toText(r.amount_fen),
          item: r.item ?? '',
        }))
      : [empty()],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const patch = (id: number, fields: Partial<Row>) =>
    setLines((prev) => prev.map((r) => (r.id === id ? { ...r, ...fields } : r)));
  const paid = asFen(total);
  const sum = lines.reduce((n, r) => n + asFen(r.amount), 0);
  const cost = lines.reduce((n, r) => n + (r.item ? asFen(r.amount) : 0), 0);
  const valid =
    paid > 0 &&
    paid <= 10_000_000 &&
    sum === paid &&
    lines.every((r) => r.name.trim() && (!r.item || meal.shopping.includes(r.item))) &&
    !!day &&
    day <= today();
  async function submit() {
    if (!valid || lock.current) return;
    lock.current = true;
    setError('');
    setBusy(true);
    try {
      const saved = await confirmAllocation(meal, {
        request_id: request,
        revision: meal.revision,
        receipt_id: draft?.id ?? null,
        spent_on: day,
        merchant,
        amount_fen: paid,
        lines: lines.map((r) => ({ name: r.name, amount_fen: asFen(r.amount), item: r.item || null })),
      });
      toast(`已记 1 笔，本餐 ¥${yuan(saved.meal_cost_fen)}`);
      window.dispatchEvent(new CustomEvent('family-receipt-confirmed', { detail: meal.id }));
      navigate(`/s/family-plan/action/${meal.id}`, { replace: true });
    } catch (e) {
      setError((e as Error).message || '还没收到入账结果，请原样重试。');
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="r-page lg-page lg-review lg-allocation">
      <NavBar title={draft ? '核对本餐小票' : '手动分摊'} />
      <div className="r-scroll">
        <fieldset disabled={busy}>
          <div className="lg-allocation-head">
            <h2>{meal.title}</h2>
            <button type="button" onClick={retake}>
              {draft ? '重拍' : '返回拍照'}
            </button>
          </div>
          <p>
            {draft ? 'AI 已按食材清单初分，请逐项核对。' : '逐项填写实付小计，选择对应的食材。'}
            整单记一笔，其他商品不计入餐费。
          </p>
          <div className="lg-allocation-bill">
            <label>
              整单实付（元）
              <input inputMode="decimal" placeholder="0.00" value={total} onChange={(e) => setTotal(e.target.value)} />
            </label>
            <div className="lg-allocation-field">
              <span>消费日期</span>
              <AppleDatePicker max={today()} value={day} onChange={setDay} ariaLabel="消费日期" />
            </div>
            <label>
              商家
              <input maxLength={40} placeholder="选填" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
            </label>
          </div>
          {lines.map((line, i) => (
            <div key={line.id} className="lg-allocation-line">
              <input
                aria-label={`商品 ${i + 1}`}
                value={line.name}
                maxLength={80}
                placeholder="商品名"
                onChange={(e) => patch(line.id, { name: e.target.value, item: '' })}
              />
              <input
                aria-label={`折后小计 ${i + 1}`}
                inputMode="decimal"
                value={line.amount}
                placeholder="小计（元）"
                onChange={(e) => patch(line.id, { amount: e.target.value })}
              />
              <button
                type="button"
                aria-label={`移除商品 ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((prev) => prev.filter((row) => row.id !== line.id))}
              >
                <X size={17} />
              </button>
              <select
                aria-label={`${line.name || '商品'}的归属 ${i + 1}`}
                value={line.item}
                onChange={(e) => patch(line.id, { item: e.target.value })}
              >
                <option value="">其他商品 · 不计入本餐</option>
                {meal.shopping.map((s) => (
                  <option key={s} value={s}>
                    本餐 · {s}
                    {meal.bought.includes(s) ? '（已买）' : ''}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <button
            type="button"
            className="lg-allocation-add"
            disabled={lines.length >= 100}
            onClick={() => setLines([...lines, empty()])}
          >
            <Plus size={17} />
            补一项
          </button>
          <p>确认后，选中的采购项会标为已买。这笔账和家庭规划关联，不能单独改删。</p>
        </fieldset>
      </div>
      <div className="lg-actions">
        {error && (
          <p role="alert" className="lg-capture-error">
            {error}
          </p>
        )}
        <p role="status">
          {!day || day > today()
            ? '请选择今天或之前的消费日期'
            : paid > 10_000_000
              ? '整单实付不能超过 10 万元'
              : !Number.isFinite(paid) || paid <= 0 || !Number.isFinite(sum)
                ? '请核对整单实付和每项折后小计，最多两位小数'
                : sum !== paid
                  ? `分项合计 ¥${yuan(sum)}，与实付相差 ¥${yuan(Math.abs(paid - sum))}`
                  : !valid
                    ? '请补全商品名并核对归属'
                    : `本餐 ¥${yuan(cost)} · 其他 ¥${yuan(paid - cost)}`}
        </p>
        <Button block disabled={!valid || busy} loading={busy} onClick={submit}>
          确认入账
        </Button>
      </div>
    </div>
  );
}
