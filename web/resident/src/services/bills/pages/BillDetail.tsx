import { Check, Copy, HelpCircle, MessageSquareWarning, ReceiptText, Split } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { sendToComplaint } from '../../../lib/link-bus';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { BASE, type BillPayment, getBill, md, money, startPay, when } from '../api';
import { BillsGlassMenu, BillsHeader, BillsHelpSheet, type BillsMenuItem, FeeAvatar, todayIso } from '../BillsUi';

function BillDetailSkeleton() {
  return (
    <Skeleton className="r-scroll bl-scroll">
      <div className="bl-req-hero">
        <Sk w={74} h={74} r={999} style={{ margin: '0 auto' }} />
        <Sk w={140} h={15} style={{ margin: '14px auto 8px' }} />
        <Sk w={164} h={46} r={12} style={{ margin: '0 auto' }} />
        <Sk w={96} h={17} style={{ margin: '12px auto 6px' }} />
        <Sk w={128} h={14} style={{ margin: '0 auto' }} />
      </div>
      <div className="bl-card bl-kv-card">
        {[120, 72, 110, 84, 150].map((w) => (
          <div key={w} className="bl-kv-row">
            <Sk w={54} h={15} />
            <Sk w={w} h={15} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 一笔账单详情：复刻生活记账 Split request / Detail 风格，支持立即缴费与一键去生活记账 AA 分账。 */
export default function BillDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [b, reload, error] = useLoad(() => getBill(id), [id]);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<{ payment: BillPayment; pay: Payment } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const openSplit = () => {
    if (!b) return;
    const amountFen = b.status === 'unpaid' ? b.due_fen : b.amount_fen;
    navigate(`/s/ledger/split/entry-${-b.id}`, {
      state: {
        entry: {
          id: -b.id,
          kind: 'expense' as const,
          amount_fen: amountFen,
          category: 'housing',
          category_name: b.fee_type,
          merchant: `${b.fee_type}（${b.period}）`,
          note: `${b.house} · ${b.calc || '生活缴费'}`,
          spent_on: b.due_date || todayIso(),
          source: 'manual' as const,
          source_name: '生活缴费',
          by: '我',
        },
      },
    });
  };

  const copyInfo = async () => {
    if (!b) return;
    const amountFen = b.status === 'unpaid' ? b.due_fen : b.amount_fen;
    const text = `${b.house} ${b.fee_type}（${b.period}）¥${money(amountFen)}${b.calc ? ` · ${b.calc}` : ''}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制账单信息');
    } catch {
      toast('复制失败，请手动截屏', 'err');
    }
  };

  const payNow = () => {
    if (b?.status !== 'unpaid' || busy) return;
    setBusy(true);
    startPay([b.id]).then(
      (r) => {
        setBusy(false);
        setPaying(r);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
        reload();
      },
    );
  };

  const menuItems: BillsMenuItem[] = [
    ...(b
      ? [
          {
            key: 'split',
            label: '去生活记账 AA 分账',
            icon: <Split size={16} />,
            onClick: openSplit,
          },
          {
            key: 'dispute',
            label: '对账单有异议',
            icon: <MessageSquareWarning size={16} />,
            onClick: () => {
              const fen = b.status === 'unpaid' ? b.due_fen : b.amount_fen;
              sendToComplaint(navigate, {
                body: `对账单 ${b.house} ${b.fee_type}（${b.period}，¥${money(fen)}）有疑问，请协助核对：`,
                source: { kind: 'link', label: '生活缴费', to: `${BASE}/bills/${b.id}` },
              });
            },
          },
          {
            key: 'copy',
            label: '复制账单信息',
            icon: <Copy size={16} />,
            onClick: () => {
              void copyInfo();
            },
          },
        ]
      : []),
    {
      key: 'help',
      label: '缴费说明',
      icon: <HelpCircle size={16} />,
      dividerBefore: Boolean(b),
      onClick: () => setHelpOpen(true),
    },
  ];

  const isPaid = b?.status === 'paid';
  const displayFen = b ? (isPaid ? b.amount_fen : b.due_fen) : 0;

  return (
    <div className="r-page bl-page">
      <BillsHeader
        title="账单详情"
        leftIcon="close"
        right={<BillsGlassMenu items={menuItems} ariaLabel="账单更多操作" />}
      />
      {error && !b && <ErrorState message={error} onRetry={reload} />}
      {!b && !error && <BillDetailSkeleton />}
      {b && (
        <div className="r-scroll bl-scroll bl-in">
          <section className="bl-req-hero" aria-label="账单金额">
            <div className="bl-req-av-box">
              <FeeAvatar feeType={b.fee_type} size={74} muted={isPaid} />
              <span className={`bl-req-badge${isPaid ? ' is-paid' : ''}`} aria-hidden="true">
                {isPaid ? <Check size={14} strokeWidth={3} /> : <ReceiptText size={13} strokeWidth={2.4} />}
              </span>
            </div>
            <p className="bl-req-by">
              {b.house} · {b.period}
            </p>
            <div className="bl-req-amount">
              <i>¥</i>
              <b>{money(displayFen)}</b>
            </div>
            <p className="bl-req-sub">{b.fee_type}</p>
            <p className={`bl-req-orange${isPaid ? ' is-paid' : ''}`}>
              {isPaid
                ? `${b.paid_via_name}已缴${b.paid_at ? ` · ${when(b.paid_at)}` : ''}`
                : `待缴 · ${md(b.due_date)}前缴就行`}
            </p>
          </section>

          <dl className="bl-card bl-kv-card">
            <div className="bl-kv-row">
              <dt>房屋</dt>
              <dd>{b.house}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>费用项目</dt>
              <dd>{b.fee_type}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>账期</dt>
              <dd>{b.period}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>应收金额</dt>
              <dd>¥{money(b.amount_fen)}</dd>
            </div>
            {b.calc && (
              <div className="bl-kv-row">
                <dt>怎么算的</dt>
                <dd>{b.calc}</dd>
              </div>
            )}
            {b.counter_paid_fen > 0 && (
              <div className="bl-kv-row">
                <dt>前台已收</dt>
                <dd className="is-orange">-¥{money(b.counter_paid_fen)}</dd>
              </div>
            )}
            <hr className="bl-kv-div" />
            {isPaid ? (
              <>
                <div className="bl-kv-row">
                  <dt>缴费方式</dt>
                  <dd>{b.paid_via_name}</dd>
                </div>
                <div className="bl-kv-row">
                  <dt>缴费时间</dt>
                  <dd>{when(b.paid_at) || '—'}</dd>
                </div>
              </>
            ) : (
              <>
                <div className="bl-kv-row">
                  <dt>还要缴</dt>
                  <dd className="is-strong">¥{money(b.due_fen)}</dd>
                </div>
                <div className="bl-kv-row">
                  <dt>缴费期限</dt>
                  <dd>{md(b.due_date)}前</dd>
                </div>
              </>
            )}
          </dl>

          {isPaid && b.paid_via === 'counter' && <p className="bl-foot">在物业前台交的，收据是前台给的纸质收据。</p>}

          <div className="bl-detail-btns">
            <button type="button" className="bl-btn-ghost bl-btn-block" onClick={openSplit}>
              <Split size={16} strokeWidth={2.2} aria-hidden="true" />
              去生活记账 AA 分账
            </button>
            {!isPaid && (
              <button type="button" className="bl-btn-black bl-btn-block" disabled={busy} onClick={payNow}>
                {busy ? '处理中…' : `立即缴费 ¥${money(b.due_fen)}`}
              </button>
            )}
            {isPaid && b.receipt_id && (
              <Link to={`${BASE}/receipts/${b.receipt_id}`} className="bl-btn-black bl-btn-block">
                <ReceiptText size={16} strokeWidth={2.2} aria-hidden="true" />
                查看电子收据
              </Link>
            )}
          </div>
        </div>
      )}

      {paying && (
        <PaySheet
          payment={paying.pay}
          onClose={() => setPaying(null)}
          onPaid={() => {
            navigator.vibrate?.(12);
            toast('缴好了');
            navigate(`${BASE}/receipts/${paying.payment.id}`);
          }}
        />
      )}

      <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
