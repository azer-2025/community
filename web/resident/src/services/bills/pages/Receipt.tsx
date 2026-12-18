import { Check, Clock3, Copy, HelpCircle, MessageSquareWarning, ReceiptText, Split, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { sendToComplaint, sendToLedger } from '../../../lib/link-bus';
import { PaySheet } from '../../../pay/PaySheet';
import { BASE, getPayment, money, when } from '../api';
import { BillsGlassMenu, BillsHeader, BillsHelpSheet, type BillsMenuItem, FeeAvatar, todayIso } from '../BillsUi';

/** 两侧社区剪影，作为电子收据卡片底部柔和水印。 */
function Neighbourhood() {
  return (
    <svg aria-hidden="true" className="bl-skyline" viewBox="0 0 390 66" preserveAspectRatio="none" fill="currentColor">
      <path
        opacity=".06"
        d="M0 66V32h23V14h22v33h13V33h16v20h21v13zm263 0V52h22V40h12v-9h12v13h18V17h23v20h22V13h18v53Z"
      />
      <path
        opacity=".10"
        d="M0 66V25h13v-4h10v4h9v41zm43 0V42l15-10 15 10v24zm268 0V38l16-11 16 11v28zm42 0V27h28v39z"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        opacity=".26"
        d="M0 66V25h32v41m-24-33h5m7 0h5m-17 8h5m7 0h5m-17 8h5m7 0h5m16-6 17-12 17 12m-31-2v25m28-25v25m-19-17h10m-8 17V56h6v10m248-27 18-12 18 12m-32-2v29m28-29v29m-19-20h10m-8 20V54h6v12m23 0V27h28v39m-21-31h4m6 0h4m-14 8h4m6 0h4m-14 8h4m6 0h4"
      />
      <path
        opacity=".14"
        d="M0 66V50q10-5 14 5 7-4 11 6 37-3 67 5zm275 0q23-6 51-4 13-11 20-2 7-4 14 1 4-11 13-7 7-11 17-5v17Z"
      />
      {[37, 87, 301, 348].map((x) => (
        <g key={x} opacity=".35" transform={`translate(${x} 53)`}>
          <ellipse rx="5" ry="9" />
          <path d="M0 3v10" stroke="currentColor" strokeWidth="1.4" />
        </g>
      ))}
    </svg>
  );
}

function ReceiptSkeleton() {
  return (
    <Skeleton className="r-scroll bl-scroll">
      <div className="bl-req-hero">
        <Sk w={74} h={74} r={999} style={{ margin: '0 auto' }} />
        <Sk w={84} h={15} style={{ margin: '14px auto 8px' }} />
        <Sk w={164} h={46} r={12} style={{ margin: '0 auto' }} />
        <Sk w={128} h={14} style={{ margin: '10px auto 0' }} />
      </div>
      <div className="bl-card bl-kv-card">
        {[112, 64, 128, 146].map((w) => (
          <div key={w} className="bl-kv-row">
            <Sk w={58} h={15} />
            <Sk w={w} h={15} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/**
 * 电子收据（A3-53）：缴费凭证（非发票）。
 * 复刻生活记账 Split request / Detail 风格，保留社区剪影水印与一键去生活记账 AA 分账。
 */
export default function Receipt() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [p, reload, error] = useLoad(() => getPayment(id), [id]);
  const [paying, setPaying] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const openSplit = () => {
    if (!p) return;
    const names = [...new Set(p.items.map((i) => i.fee_type))].join('、') || '生活缴费';
    const spentOn = p.paid_at ? p.paid_at.slice(0, 10) : todayIso();
    navigate(`/s/ledger/split/entry-${-(1000000 + p.id)}`, {
      state: {
        entry: {
          id: -(1000000 + p.id),
          kind: 'expense' as const,
          amount_fen: p.amount_fen,
          category: 'housing',
          category_name: '生活缴费',
          merchant: `${names}（${p.items.length} 笔）`,
          note: `${p.house} · 收据 ${p.receipt_no || p.pay_no}`,
          spent_on: spentOn,
          source: 'manual' as const,
          source_name: '生活缴费',
          by: p.payer || '我',
        },
      },
    });
  };

  const copyNo = async () => {
    const val = p?.receipt_no || p?.pay_no;
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      toast('已复制编号');
    } catch {
      toast('复制失败', 'err');
    }
  };

  const menuItems: BillsMenuItem[] = [
    ...(p?.status === 'paid'
      ? [
          {
            key: 'ledger',
            label: '记一笔到生活记账',
            icon: <ReceiptText size={16} />,
            onClick: () => {
              const names = [...new Set(p.items.map((i) => i.fee_type))].join('、') || '生活缴费';
              sendToLedger(navigate, {
                amount: (p.amount_fen / 100).toFixed(2),
                category: 'housing',
                merchant: `${names}（${p.items.length} 笔）`,
                note: `${p.house} · 收据 ${p.receipt_no || p.pay_no}`,
                spentOn: p.paid_at ? p.paid_at.slice(0, 10) : todayIso(),
                source: { kind: 'link', label: '生活缴费', to: `${BASE}/receipts/${p.id}` },
              });
            },
          },
          {
            key: 'split',
            label: '去生活记账 AA 分账',
            icon: <Split size={16} />,
            onClick: openSplit,
          },
          {
            key: 'dispute',
            label: '对收据有异议',
            icon: <MessageSquareWarning size={16} />,
            onClick: () =>
              sendToComplaint(navigate, {
                body: `对电子收据 ${p.receipt_no || p.pay_no}（${p.house}，金额 ¥${money(p.amount_fen)}）有疑问，请协助核对：`,
                source: { kind: 'link', label: '生活缴费', to: `${BASE}/receipts/${p.id}` },
              }),
          },
          {
            key: 'copy',
            label: p.receipt_no ? '复制收据编号' : '复制支付单号',
            icon: <Copy size={16} />,
            onClick: () => {
              void copyNo();
            },
          },
        ]
      : []),
    {
      key: 'help',
      label: '缴费说明',
      icon: <HelpCircle size={16} />,
      dividerBefore: p?.status === 'paid',
      onClick: () => setHelpOpen(true),
    },
  ];

  const pageTitle = p ? (p.status === 'paid' ? p.receipt_title || '电子收据' : '缴费单') : '电子收据';

  if (error && !p) {
    return (
      <div className="r-page bl-page">
        <BillsHeader
          title="电子收据"
          leftIcon="close"
          right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />}
        />
        <ErrorState message={error} onRetry={reload} />
        <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>
    );
  }

  if (!p) {
    return (
      <div className="r-page bl-page">
        <BillsHeader title="电子收据" leftIcon="close" />
        <ReceiptSkeleton />
      </div>
    );
  }

  if (p.status !== 'paid') {
    const isWait = p.status === 'unpaid';
    return (
      <div className="r-page bl-page">
        <BillsHeader
          title={pageTitle}
          leftIcon="close"
          right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />}
        />
        <div className="r-scroll bl-scroll bl-in">
          <section className="bl-req-hero" aria-label={isWait ? '待支付' : '已关闭'}>
            <div className="bl-req-av-box">
              <span className={`bl-receipt-seal ${isWait ? 'is-wait' : 'is-closed'}`} aria-hidden="true">
                {isWait ? <Clock3 size={34} strokeWidth={2} /> : <XCircle size={34} strokeWidth={2} />}
              </span>
            </div>
            <p className="bl-req-by">{p.house}</p>
            <div className="bl-req-amount">
              <i>¥</i>
              <b>{money(p.amount_fen)}</b>
            </div>
            <p className="bl-req-sub">{isWait ? '这笔还没付' : '这笔没付成'}</p>
            <p className={`bl-req-orange${isWait ? '' : ' is-muted'}`}>
              {isWait ? `共 ${p.items.length} 笔账单 · 确认金额后接着付就行` : '超过付款时间自动关闭，没有扣钱'}
            </p>
          </section>

          <div className="bl-detail-btns">
            {isWait && p.pay ? (
              <button type="button" className="bl-btn-black bl-btn-block" onClick={() => setPaying(true)}>
                接着付 ¥{money(p.amount_fen)}
              </button>
            ) : (
              <Link to={BASE} className="bl-btn-black bl-btn-block">
                回缴费页重新勾选
              </Link>
            )}
          </div>
        </div>
        {paying && p.pay && (
          <PaySheet
            payment={p.pay}
            onClose={() => setPaying(false)}
            onPaid={() => {
              setPaying(false);
              toast('缴好了');
              reload();
            }}
          />
        )}
        <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>
    );
  }

  const missed = p.items.filter((i) => !i.applied);

  return (
    <div className="r-page bl-page">
      <BillsHeader
        title={pageTitle}
        leftIcon="close"
        right={<BillsGlassMenu items={menuItems} ariaLabel="收据更多操作" />}
      />
      <div className="r-scroll bl-scroll bl-in">
        <article aria-label={pageTitle}>
          <section className="bl-card bl-receipt-hero" aria-label="实付金额">
            <div className="bl-req-av-box">
              <span className="bl-receipt-seal is-paid" aria-hidden="true">
                <Check size={34} strokeWidth={2.8} />
              </span>
              <span className="bl-req-badge is-paid" aria-hidden="true">
                <ReceiptText size={13} strokeWidth={2.4} />
              </span>
            </div>
            <p className="bl-req-by">{missed.length ? '支付成功' : '缴费成功'}</p>
            <div className="bl-req-amount">
              <i>¥</i>
              <b>{money(p.amount_fen)}</b>
            </div>
            <p className="bl-req-orange is-paid">
              {p.house} · 共 {p.items.length} 笔
            </p>
            <Neighbourhood />
          </section>

          {missed.length > 0 && (
            <p className="bl-warn-card">
              有 {missed.length}{' '}
              笔在你付款期间物业改了账单（或已在前台收过），没有自动记成已缴，物业财务核对后会联系你，多付的原路退回。
            </p>
          )}

          <section className="bl-card bl-kv-card" aria-label="费用明细">
            <div className="bl-sec-head">
              <h2>费用明细</h2>
              <span className="bl-muted">共 {p.items.length} 笔</span>
            </div>
            <ul className="bl-rec-items">
              {p.items.map((item) => (
                <li key={item.bill_id} className="bl-rec-item">
                  <FeeAvatar feeType={item.fee_type} size={38} />
                  <span className="bl-row-meta">
                    <b>{item.fee_type}</b>
                    <small>{item.period}</small>
                    {!item.applied && <em className="bl-part">待物业核对</em>}
                  </span>
                  <span className="bl-amt-pill is-white">
                    <i>¥</i>
                    {money(item.amount_fen)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <dl className="bl-card bl-kv-card">
            <div className="bl-kv-row">
              <dt>房屋</dt>
              <dd>{p.house}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>缴费人</dt>
              <dd>{p.payer}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>缴费时间</dt>
              <dd>{when(p.paid_at) || '—'}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>收据编号</dt>
              <dd className="bl-mono">{p.receipt_no || '—'}</dd>
            </div>
            <div className="bl-kv-row">
              <dt>支付单号</dt>
              <dd className="bl-mono">{p.pay_no}</dd>
            </div>
          </dl>

          {p.receipt_note && <p className="bl-foot">{p.receipt_note}</p>}

          <div className="bl-detail-btns">
            <button type="button" className="bl-btn-ghost bl-btn-block" onClick={openSplit}>
              <Split size={16} strokeWidth={2.2} aria-hidden="true" />
              去生活记账 AA 分账
            </button>
            <Link to={BASE} className="bl-btn-black bl-btn-block">
              返回生活缴费
            </Link>
          </div>
        </article>
      </div>
      <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
