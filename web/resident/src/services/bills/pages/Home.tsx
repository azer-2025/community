import { Check, ChevronRight, History, ReceiptText, Store } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { BASE, type Bill, type BillPayment, getBills, md, money, startPay } from '../api';

type Tab = 'unpaid' | 'paid';

/** 一笔待缴：勾选框 + 费用、周期、到期日 + 要缴多少（前台交过一部分的写清楚） */
function UnpaidRow({ bill, on, onToggle }: { bill: Bill; on: boolean; onToggle: () => void }) {
  return (
    <li className={`bl-row${on ? ' on' : ''}`}>
      <button className="bl-check" aria-pressed={on} aria-label={`选 ${bill.fee_type}`} onClick={onToggle}>
        <i>{on && <Check size={15} strokeWidth={3} />}</i>
      </button>
      <Link to={`${BASE}/bill/${bill.id}`} className="bl-main">
        <span className="bl-t">
          <b>{bill.fee_type}</b>
          <small>
            {bill.period} · {md(bill.due_date)}前
          </small>
          {bill.counter_paid_fen > 0 && (
            <em className="bl-part">
              <Store size={13} /> 前台已收 ¥{money(bill.counter_paid_fen)}，只缴剩下的
            </em>
          )}
        </span>
        <span className="bl-amt">
          ¥{money(bill.due_fen)}
          <ChevronRight size={16} />
        </span>
      </Link>
    </li>
  );
}

function PaidRow({ bill }: { bill: Bill }) {
  return (
    <li className="bl-row">
      <Link to={`${BASE}/bill/${bill.id}`} className="bl-main">
        <span className="bl-t">
          <b>{bill.fee_type}</b>
          <small>{bill.period}</small>
        </span>
        <span className="bl-amt paid">
          <Pill tone={bill.paid_via === 'online' ? 'green' : 'gray'}>{bill.paid_via_name}已缴</Pill>
          <ChevronRight size={16} />
        </span>
      </Link>
    </li>
  );
}

/** 首页骨架：主卡（房屋、待缴笔数、大金额、到期）+ 待缴/已缴页签 + 全选行 + 两笔待缴（勾选框、费用与周期、金额）+ 底部合计条 */
function BillsHomeSkeleton() {
  return (
    <Skeleton className="bl-sk">
      <div className="r-scroll bl-scroll">
        <section className="bl-hero bl-sk-hero">
          <Sk w={150} h={13} style={{ marginBottom: 8 }} />
          <Sk w={110} h={15} />
          <Sk w={170} h={40} r={10} style={{ margin: '4px 0' }} />
          <Sk w={160} h={15} />
        </section>
        <div className="bl-tabs">
          <span className="bl-sk-tab on">
            <Sk w={52} h={15} />
          </span>
          <span className="bl-sk-tab">
            <Sk w={32} h={15} />
          </span>
        </div>
        <div className="bl-pickall">
          <span className="bl-check">
            <Sk w={22} h={22} />
            <Sk w={30} h={15} />
          </span>
          <Sk w={170} h={13} />
        </div>
        <ul className="r-card bl-list">
          {[96, 64].map((w) => (
            <li key={w} className="bl-row">
              <span className="bl-check">
                <Sk w={22} h={22} />
              </span>
              <span className="bl-main">
                <span className="bl-t">
                  <Sk w={w} h={17} />
                  <Sk w={150} h={13} style={{ marginTop: 3 }} />
                </span>
                <Sk w={72} h={17} />
              </span>
            </li>
          ))}
        </ul>
        <div className="bl-foot">
          <SkText widths={['94%', '62%']} size={13} gap={8} />
        </div>
      </div>
      <div className="bl-bar">
        <span>
          <Sk w={56} h={13} />
          <Sk w={96} h={22} style={{ marginTop: 4 }} />
        </span>
        <Sk w={128} h={48} r={12} />
      </div>
    </Skeleton>
  );
}

/**
 * 物业缴费首页（A3-51、A3-52）：顶上一张卡写本户待缴合计；待缴的默认全勾上，底部「合并缴费」→ 中台按勾的账单算金额建支付单 →
 * 收银台付钱 → 付好了跳电子收据。已缴的另一个页签看。只写「待缴」，不写「欠费」，不算滞纳金（D-107）。
 */
export default function Home() {
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('unpaid');
  const [data, reload, error] = useLoad(() => getBills(), []);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<{ payment: BillPayment; pay: Payment } | null>(null);

  const unpaid = useMemo(() => data?.items.filter((b) => b.status === 'unpaid') ?? [], [data]);
  const paid = useMemo(() => data?.items.filter((b) => b.status === 'paid') ?? [], [data]);
  useEffect(() => setPicked(new Set(unpaid.map((b) => b.id))), [unpaid]);

  const total = unpaid.filter((b) => picked.has(b.id)).reduce((s, b) => s + b.due_fen, 0);
  const toggle = (id: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = unpaid.length > 0 && picked.size === unpaid.length;

  const pay = () => {
    setBusy(true);
    startPay([...picked]).then(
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

  const right = (
    <Link to={`${BASE}/records`} className="bl-navlink" aria-label="缴费记录">
      <History size={20} />
    </Link>
  );

  if (error && !data) {
    return (
      <div className="r-page bl">
        <NavBar title="物业缴费" right={right} />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="r-page bl">
        <NavBar title="物业缴费" right={right} />
        <BillsHomeSkeleton />
      </div>
    );
  }

  const s = data.summary;
  return (
    <div className="r-page bl">
      <NavBar title="物业缴费" right={right} />
      <div className="r-scroll bl-scroll">
        <section className="bl-hero bl-in">
          <span className="bl-hero-house">{data.house}</span>
          {s.unpaid ? (
            <>
              <small>待缴 {s.unpaid} 笔，合计</small>
              <p className="bl-hero-amt">
                <em>¥</em>
                {money(s.unpaid_fen)}
              </p>
              {s.next_due && <small>最早一笔 {md(s.next_due)}前缴就行</small>}
            </>
          ) : (
            <>
              <p className="bl-hero-ok">
                <Check size={26} strokeWidth={2.6} /> 都缴清了
              </p>
              <small>新账单出来了会发消息告诉你</small>
            </>
          )}
        </section>

        <div className="bl-tabs" role="tablist">
          {(
            [
              ['unpaid', `待缴 ${unpaid.length}`],
              ['paid', '已缴'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              className={tab === k ? 'on' : ''}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'unpaid' &&
          (unpaid.length ? (
            <>
              <div className="bl-pickall">
                <button
                  className="bl-check"
                  aria-pressed={allOn}
                  onClick={() => setPicked(allOn ? new Set() : new Set(unpaid.map((b) => b.id)))}
                >
                  <i>{allOn && <Check size={15} strokeWidth={3} />}</i>
                  全选
                </button>
                <small>勾几笔一起缴，金额按物业账单算</small>
              </div>
              <ul className="r-card bl-list bl-in">
                {unpaid.map((b) => (
                  <UnpaidRow key={b.id} bill={b} on={picked.has(b.id)} onToggle={() => toggle(b.id)} />
                ))}
              </ul>
            </>
          ) : (
            <Empty>
              <ReceiptText size={32} strokeWidth={1.6} />
              <p>没有待缴的账单</p>
            </Empty>
          ))}

        {tab === 'paid' &&
          (paid.length ? (
            <ul className="r-card bl-list bl-in">
              {paid.map((b) => (
                <PaidRow key={b.id} bill={b} />
              ))}
            </ul>
          ) : (
            <Empty>还没有缴过的账单</Empty>
          ))}

        <p className="bl-foot">
          账单由物业每月导入，对金额有疑问请找物业前台。在前台交的钱不出电子收据，前台给纸质收据。
        </p>
      </div>

      {tab === 'unpaid' && unpaid.length > 0 && (
        <div className="bl-bar">
          <span>
            <small>已选 {picked.size} 笔</small>
            <b>¥{money(total)}</b>
          </span>
          <Button loading={busy} disabled={!picked.size} onClick={pay}>
            {picked.size > 1 ? '合并缴费' : '去缴费'}
          </Button>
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
    </div>
  );
}
