import { CalendarPlus, Check, CheckCircle2, CheckSquare, HelpCircle, History, Sparkles, Square } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppleChipGroup, Empty, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { askButler, sendToFamilyPlan } from '../../../lib/link-bus';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { BASE, type Bill, type BillPayment, getBills, md, money, startPay } from '../api';
import {
  type BillBarSegment,
  BillsGlassMenu,
  BillsHeader,
  BillsHelpSheet,
  type BillsMenuItem,
  BillsProportionBar,
  billColorAt,
  FeeAvatar,
} from '../BillsUi';

type Tab = 'unpaid' | 'paid';

function buildSegments(bills: Bill[], getFen: (b: Bill) => number): { totalFen: number; segments: BillBarSegment[] } {
  const map = new Map<string, number>();
  for (const b of bills) {
    const v = Math.max(0, getFen(b));
    if (v <= 0) continue;
    map.set(b.fee_type, (map.get(b.fee_type) ?? 0) + v);
  }
  const entries = [...map.entries()].sort((a, b) => b[1] - a[1]);
  const totalFen = entries.reduce((sum, [, v]) => sum + v, 0);
  if (totalFen <= 0) return { totalFen: 0, segments: [] };
  const segments: BillBarSegment[] = entries.map(([label, fen], i) => ({
    key: label,
    label,
    pct: (fen / totalFen) * 100,
    color: billColorAt(i),
  }));
  return { totalFen, segments };
}

/** 一笔待缴：圆形黑勾 + 费用图标 + 名称/周期/前台已收提示 + 右侧柔灰金额胶囊 */
function UnpaidRow({ bill, on, onToggle }: { bill: Bill; on: boolean; onToggle: () => void }) {
  return (
    <li className={`bl-row${on ? ' is-on' : ''}`}>
      <button
        type="button"
        className={`bl-check${on ? ' is-on' : ''}`}
        aria-pressed={on}
        aria-label={`选择 ${bill.fee_type}`}
        onClick={onToggle}
      >
        <i>{on && <Check size={14} strokeWidth={3} />}</i>
      </button>
      <Link to={`${BASE}/bill/${bill.id}`} className="bl-row-link">
        <FeeAvatar feeType={bill.fee_type} size={42} />
        <span className="bl-row-meta">
          <b>{bill.fee_type}</b>
          <small>
            {bill.period} · {md(bill.due_date)}前
          </small>
          {bill.counter_paid_fen > 0 && (
            <em className="bl-part">前台已收 ¥{money(bill.counter_paid_fen)}，只缴剩下的</em>
          )}
        </span>
        <span className={`bl-amt-pill${on ? '' : ' is-muted'}`}>
          <i>¥</i>
          {money(bill.due_fen)}
        </span>
      </Link>
    </li>
  );
}

function PaidRow({ bill }: { bill: Bill }) {
  return (
    <li className="bl-row">
      <Link to={`${BASE}/bill/${bill.id}`} className="bl-row-link">
        <FeeAvatar feeType={bill.fee_type} size={42} muted />
        <span className="bl-row-meta">
          <b>{bill.fee_type}</b>
          <small>
            {bill.period} · {bill.paid_via_name}已缴
          </small>
        </span>
        <span className={`bl-amt-pill ${bill.paid_via === 'online' ? 'is-paid' : 'is-muted'}`}>
          <i>¥</i>
          {money(bill.amount_fen)}
        </span>
      </Link>
    </li>
  );
}

function BillsHomeSkeleton() {
  return (
    <Skeleton className="bl-sk">
      <div className="r-scroll bl-scroll">
        <section className="bl-card bl-total-card" aria-label="加载账单">
          <div className="bl-total-top">
            <div>
              <Sk w={132} h={20} />
              <Sk w={156} h={14} style={{ marginTop: 8 }} />
            </div>
            <Sk w={58} h={18} />
          </div>
          <div className="bl-total-bottom">
            <Sk w={64} h={15} />
            <Sk w={156} h={38} r={10} />
          </div>
        </section>
        <div className="bl-seg" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          <Sk w="100%" h={38} r={999} />
          <Sk w="60%" h={14} style={{ justifySelf: 'center' }} />
        </div>
        <section className="bl-card bl-bar-card" aria-label="加载费用构成">
          <div className="bl-bar-head">
            <Sk w={96} h={15} />
            <Sk w={72} h={17} />
          </div>
          <Sk w="100%" h={9} r={999} style={{ margin: '12px 0 14px' }} />
          <div className="bl-bar-legend">
            <Sk w={92} h={14} />
            <Sk w={78} h={14} />
          </div>
        </section>
        <div className="bl-list-sk">
          {[102, 76].map((w) => (
            <div key={w} className="bl-row">
              <Sk w={24} h={24} r={999} />
              <Sk w={42} h={42} r={999} />
              <span className="bl-row-meta">
                <Sk w={w} h={16} />
                <Sk w={140} h={13} style={{ marginTop: 6 }} />
              </span>
              <Sk w={86} h={34} r={999} />
            </div>
          ))}
        </div>
      </div>
    </Skeleton>
  );
}

/**
 * 生活缴费首页（A3-51、A3-52，D-107）：
 * 极简纯白画布 + #F6F6F6 柔灰总计卡 + 滑动胶囊分段 + 彩色费用比例条 + 透明渐变底部合并缴费栏。
 * 只写「待缴」，不写「欠费」，不算滞纳金。
 */
export default function Home() {
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('unpaid');
  const [data, reload, error] = useLoad(() => getBills(), []);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<{ payment: BillPayment; pay: Payment } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const unpaid = useMemo(() => data?.items.filter((b) => b.status === 'unpaid') ?? [], [data]);
  const paid = useMemo(() => data?.items.filter((b) => b.status === 'paid') ?? [], [data]);
  useEffect(() => setPicked(new Set(unpaid.map((b) => b.id))), [unpaid]);

  const pickedBills = useMemo(() => unpaid.filter((b) => picked.has(b.id)), [unpaid, picked]);
  const total = useMemo(() => pickedBills.reduce((s, b) => s + b.due_fen, 0), [pickedBills]);
  const allOn = unpaid.length > 0 && picked.size === unpaid.length;

  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () => {
    setPicked(allOn ? new Set() : new Set(unpaid.map((b) => b.id)));
  };

  const unpaidBar = useMemo(() => {
    const source = pickedBills.length > 0 ? pickedBills : unpaid;
    return buildSegments(source, (b) => b.due_fen);
  }, [pickedBills, unpaid]);

  const paidBar = useMemo(() => buildSegments(paid, (b) => b.amount_fen), [paid]);

  const pay = () => {
    if (!picked.size || busy) return;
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

  const unpaidTotal = useMemo(() => unpaid.reduce((s, b) => s + b.due_fen, 0), [unpaid]);

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '带账单问 AI 管家',
      icon: <Sparkles size={16} />,
      onClick: () =>
        askButler(navigate, {
          prompt:
            unpaid.length > 0
              ? `我目前有 ${unpaid.length} 笔待缴账单，合计 ${money(unpaidTotal)}（${unpaid
                  .slice(0, 4)
                  .map((b) => `${b.fee_type} ${money(b.due_fen)}`)
                  .join('、')}）。帮我核对一下并提醒我怎么安排家庭预算。`
              : `我目前没有待缴账单，已缴 ${paid.length} 笔。帮我分析一下这个月的居家水电物业支出。`,
          source: { kind: 'link', label: '生活缴费', to: `${BASE}/` },
        }),
    },
    ...(unpaid.length > 0
      ? [
          {
            key: 'plan',
            label: '待缴同步到家庭规划',
            icon: <CalendarPlus size={16} />,
            onClick: () =>
              sendToFamilyPlan(navigate, {
                title: `缴纳 ${unpaid.length} 笔生活账单`,
                content: `合计 ${money(unpaidTotal)}：${unpaid.map((b) => `${b.fee_type} ${money(b.due_fen)}`).join('、')}`,
                source: { kind: 'link', label: '生活缴费', to: `${BASE}/` },
              }),
          },
        ]
      : []),
    {
      key: 'records',
      label: '缴费记录',
      icon: <History size={16} />,
      onClick: () => navigate(`${BASE}/records`),
    },
    ...(unpaid.length > 0
      ? [
          {
            key: 'toggle-all',
            label: allOn ? '取消全选' : '全选待缴账单',
            icon: allOn ? <Square size={16} /> : <CheckSquare size={16} />,
            onClick: () => {
              setTab('unpaid');
              toggleAll();
            },
          },
        ]
      : []),
    {
      key: 'help',
      label: '缴费说明',
      icon: <HelpCircle size={16} />,
      dividerBefore: true,
      onClick: () => setHelpOpen(true),
    },
  ];

  const headerRight = <BillsGlassMenu items={menuItems} ariaLabel="生活缴费更多操作" />;

  if (error && !data) {
    return (
      <div className="r-page bl-page">
        <BillsHeader title="生活缴费" right={headerRight} />
        <ErrorState message={error} onRetry={reload} />
        <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="r-page bl-page">
        <BillsHeader title="生活缴费" right={headerRight} />
        <BillsHomeSkeleton />
        <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>
    );
  }

  const s = data.summary;
  const heroIsPartial = s.unpaid > 0 && picked.size > 0 && picked.size < unpaid.length;
  const heroFen = s.unpaid > 0 ? (picked.size > 0 ? total : s.unpaid_fen) : 0;
  const heroLabel = s.unpaid > 0 ? (heroIsPartial ? `已选 ${picked.size} 笔` : '待缴合计') : '当前状态';

  return (
    <div className="r-page bl-page">
      <BillsHeader title="生活缴费" right={headerRight} />
      <div className="r-scroll bl-scroll">
        <section className="bl-card bl-total-card bl-in" aria-label="本户账单汇总">
          <div className="bl-total-top">
            <div className="bl-total-info">
              <h2>{data.house || '本户账单'}</h2>
              <small>
                {s.unpaid > 0
                  ? `待缴 ${s.unpaid} 笔${s.next_due ? ` · ${md(s.next_due)}前` : ''}`
                  : '新账单出来了会发消息告诉你'}
              </small>
            </div>
            <Link to={`${BASE}/records`} className="bl-orange-link">
              缴费记录
            </Link>
          </div>
          <div className="bl-total-bottom">
            <span className="bl-muted">{heroLabel}</span>
            {s.unpaid > 0 ? (
              <span className="bl-total-num">
                <i>¥</i>
                <b>{money(heroFen)}</b>
              </span>
            ) : (
              <span className="bl-all-clear">
                <CheckCircle2 size={20} strokeWidth={2.2} aria-hidden="true" />
                都缴清了
              </span>
            )}
          </div>
        </section>

        <AppleChipGroup<Tab>
          ariaLabel="账单状态切换"
          variant="track"
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            { value: 'unpaid', label: '待缴', badge: unpaid.length },
            { value: 'paid', label: '已缴', badge: paid.length > 0 ? paid.length : undefined },
          ]}
        />

        <div key={tab} className="ap-pane-enter">
          {tab === 'unpaid' &&
            (unpaid.length > 0 ? (
              <>
                <BillsProportionBar
                  title={pickedBills.length > 0 ? `费用构成 · 已选 ${pickedBills.length} 笔` : '费用构成 · 全部待缴'}
                  valueText={`¥${money(unpaidBar.totalFen)}`}
                  segments={unpaidBar.segments}
                />
                <div className="bl-pickall">
                  <button
                    type="button"
                    className={`bl-check bl-check-label${allOn ? ' is-on' : ''}`}
                    aria-pressed={allOn}
                    onClick={toggleAll}
                  >
                    <i>{allOn && <Check size={14} strokeWidth={3} />}</i>
                    <span>全选</span>
                  </button>
                  <small>勾几笔一起缴，金额按物业账单算</small>
                </div>
                <ul className="bl-list bl-in">
                  {unpaid.map((b) => (
                    <UnpaidRow key={b.id} bill={b} on={picked.has(b.id)} onToggle={() => toggle(b.id)} />
                  ))}
                </ul>
              </>
            ) : (
              <Empty>
                <p>没有待缴的账单</p>
                <small>有新账单时会第一时间提醒你</small>
              </Empty>
            ))}

          {tab === 'paid' &&
            (paid.length > 0 ? (
              <>
                <BillsProportionBar
                  title={`已缴构成 · 共 ${paid.length} 笔`}
                  valueText={`¥${money(paidBar.totalFen)}`}
                  segments={paidBar.segments}
                />
                <ul className="bl-list bl-in">
                  {paid.map((b) => (
                    <PaidRow key={b.id} bill={b} />
                  ))}
                </ul>
              </>
            ) : (
              <Empty>
                <p>还没有缴过的账单</p>
              </Empty>
            ))}
        </div>

        <p className="bl-foot">账单由物业每月导入，对金额有疑问请找物业前台。在前台交的钱请保存纸质收据。</p>
      </div>

      {tab === 'unpaid' && unpaid.length > 0 && (
        <div className="bl-bottom-bar">
          <div className="bl-dock">
            <div className="bl-dock-sum">
              <small>已选 {picked.size} 笔</small>
              <b>¥{money(total)}</b>
            </div>
            <button type="button" className="bl-btn-black bl-dock-cta" disabled={!picked.size || busy} onClick={pay}>
              {busy ? '处理中…' : picked.size > 1 ? '合并缴费' : '去缴费'}
            </button>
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
