import { useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { addEntry, BASE, getMeta, getReceipt, type Kind, type Meta, type Receipt, today } from '../api';
import { NavBar } from './ReceiptNavBar';

export default function ReceiptReview() {
  const { receiptId = '' } = useParams();
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [receipt, reloadReceipt, receiptError] = useLoad(() => getReceipt(receiptId), [receiptId]);

  if (!/^[1-9]\d*$/.test(receiptId)) return <Navigate to={BASE + '/scan'} replace />;
  if (!receiptError && receipt?.id === Number(receiptId) && receipt.entry_id) {
    return <Navigate to={BASE + '/entry/' + receipt.entry_id} replace />;
  }

  const error = metaError || receiptError;
  return (
    <div className="r-page lg-page lg-review">
      <NavBar title="核对小票" />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadReceipt();
          }}
        />
      ) : receipt?.id === Number(receiptId) && !receipt.result.readable ? (
        <div className="r-scroll lg-scroll">
          <p className="lg-capture-error" role="alert">
            这张小票没认清楚，请重拍或手动记一笔。
          </p>
          <div className="lg-actions">
            <Link to={BASE + '/scan'} className="r-btn primary block" replace>
              重拍
            </Link>
          </div>
        </div>
      ) : meta && receipt?.id === Number(receiptId) ? (
        <Form key={receipt.id} meta={meta} receipt={receipt} />
      ) : (
        <Skeleton>
          <div className="r-card">
            <Sk w={150} h={22} />
            <Sk w="100%" h={44} />
            <Sk w="100%" h={44} />
          </div>
        </Skeleton>
      )}
    </div>
  );
}

type Draft = { kind: Kind; amount: string; category: string; date: string; merchant: string; note: string };
function Form({ meta, receipt }: { meta: Meta; receipt: Receipt }) {
  const r = receipt.result;
  const [draft, setDraft] = useState<Draft>(() => ({
    kind: 'expense',
    amount: r.amount_fen === null ? '' : String(r.amount_fen / 100),
    category:
      r.category && r.category in meta.expense_categories ? r.category : Object.keys(meta.expense_categories)[0],
    date: r.spent_on ?? today(),
    merchant: r.merchant,
    note: r.items.slice(0, 4).join('、').slice(0, meta.limits.note),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  const navigate = useNavigate();
  const toast = useToast();
  const patch = (p: Partial<Draft>) => setDraft((old) => ({ ...old, ...p }));
  const cats = draft.kind === 'expense' ? meta.expense_categories : meta.income_categories;
  const fen = Math.round(Number(draft.amount) * 100);
  const amountValid =
    /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(draft.amount) && fen > 0 && fen <= meta.limits.amount_max_fen;
  const dayValid = Boolean(draft.date && draft.date <= today());
  const ready = amountValid && dayValid;
  const save = async () => {
    if (!ready || active.current) return;
    active.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await addEntry({
        kind: draft.kind,
        amount_fen: fen,
        spent_on: draft.date,
        category: draft.category,
        merchant: draft.merchant.trim(),
        note: draft.note,
        receipt_id: receipt.id,
      });
      toast('记好了');
      navigate(BASE + '/entry/' + saved.id, { replace: true });
    } catch (e) {
      // A network failure may occur after save. Verify the prior result before a second attempt.
      const old = await getReceipt(String(receipt.id)).catch(() => null);
      if (old?.entry_id) {
        toast('记好了');
        navigate(BASE + '/entry/' + old.entry_id, { replace: true });
        return;
      }
      setError(e instanceof Error && e.message ? e.message : '没能记账，请核对后重试。');
      setSaving(false);
      active.current = false;
    }
  };
  return (
    <>
      <div className="r-scroll lg-scroll">
        <div className="lg-ai">
          <Emoji e="🧾" size={19} />
          <span>
            <Pill tone="blue">{receipt.label}</Pill> {receipt.tip}
            {r.amount_fen === null && '；金额没认出来，请自己填'}
            {!r.spent_on && '；日期未识别，请核对'}
          </span>
          <button type="button" disabled={saving} onClick={() => navigate(BASE + '/scan', { replace: true })}>
            重拍
          </button>
        </div>
        <div className="lg-seg">
          {(Object.keys(meta.kinds) as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={draft.kind === k}
              disabled={saving}
              onClick={() => {
                if (draft.kind === k) return;
                const choices = k === 'expense' ? meta.expense_categories : meta.income_categories;
                patch({ kind: k, category: Object.keys(choices)[0] });
              }}
            >
              {meta.kinds[k]}
            </button>
          ))}
        </div>
        <div className="r-card">
          <label className="lg-label" htmlFor="lg-review-amount">
            金额（元）
          </label>
          <div className="lg-amount">
            <span>¥</span>
            <input
              id="lg-review-amount"
              inputMode="decimal"
              placeholder="0.00"
              value={draft.amount}
              disabled={saving}
              onChange={(e) => patch({ amount: e.target.value.replace(/[^\d.]/g, '') })}
            />
          </div>
          {!amountValid && draft.amount && (
            <p role="alert" className="lg-capture-error">
              请填写有效金额，最多两位小数
            </p>
          )}
          <span className="lg-label">分类</span>
          <div className="lg-chips">
            {Object.entries(cats).map(([k, label]) => (
              <button
                type="button"
                aria-pressed={draft.category === k}
                key={k}
                disabled={saving}
                onClick={() => patch({ category: k })}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="lg-label" htmlFor="lg-review-date">
            日期
          </label>
          <input
            id="lg-review-date"
            className="lg-input"
            type="date"
            max={today()}
            value={draft.date}
            disabled={saving}
            onChange={(e) => patch({ date: e.target.value })}
          />
          {!dayValid && (
            <p role="alert" className="lg-capture-error">
              请选择今天或之前的日期
            </p>
          )}
          <label className="lg-label" htmlFor="lg-review-merchant">
            {draft.kind === 'expense' ? '在哪儿花的' : '从哪儿来的'}（选填）
          </label>
          <input
            id="lg-review-merchant"
            className="lg-input"
            maxLength={meta.limits.merchant}
            value={draft.merchant}
            disabled={saving}
            placeholder={draft.kind === 'expense' ? '如：鲜丰生鲜' : '如：单位'}
            onChange={(e) => patch({ merchant: e.target.value })}
          />
          <label className="lg-label" htmlFor="lg-review-note">
            备注（选填）
          </label>
          <input
            id="lg-review-note"
            className="lg-input"
            maxLength={meta.limits.note}
            value={draft.note}
            disabled={saving}
            placeholder="买了什么、给谁买的"
            onChange={(e) => patch({ note: e.target.value })}
          />
        </div>
      </div>
      <div className="lg-actions">
        {error && (
          <p role="alert" className="lg-capture-error">
            {error}
          </p>
        )}
        <Button block disabled={!ready} loading={saving} onClick={save}>
          确认入账
        </Button>
      </div>
    </>
  );
}
