import { CircleCheck, CircleX, Clock3 } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { PaySheet } from '../../../pay/PaySheet';
import { getPayment, money, when } from '../api';

/** 电子收据骨架：顶上对勾 + 缴费成功 + 时间，下面收据卡（标题、编号、四行信息、两笔账单、合计、说明） */
function ReceiptSkeleton() {
  return (
    <Skeleton className="r-scroll bl-scroll">
      <div className="bl-done">
        <Sk w={44} h={44} />
        <Sk w={84} h={19} style={{ marginTop: 4 }} />
        <Sk w={110} h={13} style={{ marginTop: 4 }} />
      </div>
      <div className="r-card bl-receipt">
        <header className="bl-sk-center">
          <Sk w={170} h={17} />
          <Sk w={130} h={13} style={{ marginTop: 6 }} />
        </header>
        <div className="bl-facts">
          {[
            [30, 120],
            [44, 40],
            [58, 110],
            [58, 170],
          ].map(([a, b]) => (
            <div key={`${a}-${b}`}>
              <Sk w={a} h={15} />
              <Sk w={b} h={15} />
            </div>
          ))}
        </div>
        <ul className="bl-items">
          {[56, 72].map((w) => (
            <li key={w}>
              <span>
                <Sk w={w} h={17} />
                <Sk w={64} h={13} style={{ marginTop: 4 }} />
              </span>
              <Sk w={60} h={17} />
            </li>
          ))}
        </ul>
        <div className="bl-total bl-sk-total">
          <Sk w={110} h={19} />
        </div>
        <footer className="bl-sk-center">
          <Sk w={220} h={13} />
        </footer>
      </div>
    </Skeleton>
  );
}

/**
 * 电子收据（A3-53）：缴费凭证，写明不是发票。付好了从收银台跳过来；站内信、缴费记录也链到这里。
 * 还没付的（中途关了收银台）可以接着付；过了付款期限的说明没付成，回首页重新勾。
 */
export default function Receipt() {
  const { id = '' } = useParams();
  const toast = useToast();
  const [p, reload, error] = useLoad(() => getPayment(id), [id]);
  const [paying, setPaying] = useState(false);

  if (error && !p) {
    return (
      <div className="r-page bl">
        <NavBar title="电子收据" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="r-page bl">
        <NavBar title="电子收据" />
        <ReceiptSkeleton />
      </div>
    );
  }

  if (p.status !== 'paid') {
    return (
      <div className="r-page bl">
        <NavBar title="缴费单" />
        <div className="r-scroll">
          <div className="r-card bl-wait bl-in">
            {p.status === 'unpaid' ? <Clock3 size={40} strokeWidth={1.6} /> : <CircleX size={40} strokeWidth={1.6} />}
            <b>{p.status === 'unpaid' ? '这笔还没付' : '这笔没付成'}</b>
            <p>
              ¥{money(p.amount_fen)} · {p.items.length} 笔账单
            </p>
            <small>
              {p.status === 'unpaid'
                ? '确认金额后接着付就行'
                : '超过付款时间自动关了，没有扣钱。回到缴费页重新勾选再缴'}
            </small>
            {p.status === 'unpaid' && p.pay && (
              <Button block onClick={() => setPaying(true)}>
                接着付 ¥{money(p.amount_fen)}
              </Button>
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
      </div>
    );
  }

  const missed = p.items.filter((i) => !i.applied);
  return (
    <div className="r-page bl">
      <NavBar title="电子收据" />
      <div className="r-scroll bl-scroll">
        <div className="bl-done bl-in">
          <CircleCheck size={44} strokeWidth={1.8} />
          <b>缴费成功</b>
          <small>{when(p.paid_at)}</small>
        </div>
        <article className="r-card bl-receipt bl-in" aria-label={p.receipt_title}>
          <header>
            <h2>{p.receipt_title}</h2>
            <span>No. {p.receipt_no}</span>
          </header>
          <dl className="bl-facts">
            <div>
              <dt>房屋</dt>
              <dd>{p.house}</dd>
            </div>
            <div>
              <dt>缴费人</dt>
              <dd>{p.payer}</dd>
            </div>
            <div>
              <dt>缴费时间</dt>
              <dd>{when(p.paid_at)}</dd>
            </div>
            <div>
              <dt>支付单号</dt>
              <dd className="bl-mono">{p.pay_no}</dd>
            </div>
          </dl>
          <ul className="bl-items">
            {p.items.map((i) => (
              <li key={i.bill_id}>
                <span>
                  <b>{i.fee_type}</b>
                  <small>{i.period}</small>
                </span>
                <em>¥{money(i.amount_fen)}</em>
              </li>
            ))}
          </ul>
          <p className="bl-total">
            合计 <b>¥{money(p.amount_fen)}</b>
          </p>
          <footer>{p.receipt_note}</footer>
        </article>
        {missed.length > 0 && (
          <p className="bl-warn">
            有 {missed.length}{' '}
            笔在你付款期间物业改了账单（或已在前台收过），没有自动记成已缴，物业财务核对后会联系你，多付的原路退回。
          </p>
        )}
      </div>
    </div>
  );
}
