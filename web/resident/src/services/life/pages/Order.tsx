import { BellRing, CircleCheck, CreditCard, MessageSquareWarning, Star, Undo2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useToast } from '../../../components';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { ACTIVE, type Act, act, getOrder, getOrderPay, type LifeOrder, rmb, short, when } from '../api';
import { CatIcon } from '../look';
import { TONE } from './Orders';

const POLL_MS = 4000;
const CANCEL_REASONS = ['时间不合适', '不需要了', '下错了'];

/** 每个状态给居民的一句话 */
function say(o: LifeOrder): string {
  switch (o.status) {
    case 'unpaid':
      return '还没付款，付好了平台才派单';
    case 'created':
      return '已付款，正在给你找服务商';
    case 'dispatched':
      return `已派给${o.provider}，等对方接单`;
    case 'accepted':
      return `${o.provider}会在 ${when(o.appointment_at)} 上门`;
    case 'serving':
      return `${o.provider}的师傅正在服务`;
    case 'finished':
      return '师傅说做完了，看看满不满意';
    case 'checked':
      return '给这次服务打个分吧';
    case 'closed':
      return o.rating ? `你打了 ${o.rating} 星，谢谢评价` : '服务已完成';
    default:
      return `已取消：${o.cancel_reason}`;
  }
}

/**
 * 订单详情（B3-41、B4-32、B4-33、B5-41）：进度、付款 / 退款、取消（先告诉居民现在取消能退多少）、催单、
 * 验收（不通过返工）、评价、投诉。页面开着时隔几秒刷新，服务商在服务商端一动这里就跟着变。
 */
/** 订单还没回来：头卡（品类图标、服务名 + 状态胶囊、一句进度）、进度步骤、上门/地址/金额/单号几行 */
function OrderSkeleton() {
  return (
    <Skeleton>
      <div className="r-card lf-hero">
        <Sk w={52} h={52} r={12} />
        <span className="lf-t">
          <span className="lf-sk-row">
            <Sk w={84} h={17} r={6} />
            <Sk w={52} h={22} r={11} />
          </span>
          <Sk w="66%" h={13} r={5} style={{ margin: '2px 0' }} />
        </span>
      </div>
      <ol className="r-card lf-steps">
        {[52, 52, 52, 66, 52].map((w, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
          <li key={k}>
            <i />
            <Sk w={w} h={15} r={5} />
            <Sk w={70} h={12} r={4} />
          </li>
        ))}
      </ol>
      <dl className="r-card lf-facts">
        {[
          ['上门', '52%'],
          ['地址', '36%'],
          ['金额', '80%'],
          ['单号', '42%'],
        ].map(([k, w]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd style={{ flex: 1 }}>
              <Sk w={w} h={15} r={5} style={{ margin: '4px 0' }} />
            </dd>
          </div>
        ))}
      </dl>
    </Skeleton>
  );
}

export default function Order() {
  const { no = '' } = useParams();
  const toast = useToast();
  const [o, setO] = useState<LifeOrder | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'' | 'cancel' | 'redo' | 'complain'>('');
  const [text, setText] = useState('');
  const [stars, setStars] = useState(0);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<Payment | null>(null);

  const load = useCallback(() => {
    getOrder(no).then(
      (n) => {
        setO(n);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, [no]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!o || !ACTIVE.has(o.status)) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [o, load]);

  const run = (a: Act, body: { reason?: string; passed?: boolean; stars?: number }, done: string) => {
    setBusy(true);
    act(no, a, body).then(
      (n) => {
        setBusy(false);
        setO(n);
        setMode('');
        setText('');
        navigator.vibrate?.(12);
        toast(done);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message);
      },
    );
  };
  const openForm = (m: 'cancel' | 'complain') => {
    setText('');
    setMode(m);
  };
  const openPay = () => {
    setBusy(true);
    getOrderPay(no).then(
      (p) => {
        setBusy(false);
        setPaying(p);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message);
        load();
      },
    );
  };

  if (error && !o) {
    return (
      <div className="r-page lf">
        <NavBar title="订单详情" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!o) {
    return (
      <div className="r-page lf">
        <NavBar title="订单详情" />
        <div className="r-scroll">
          <OrderSkeleton />
        </div>
      </div>
    );
  }
  const can = (a: Act) => o.actions.includes(a);
  const now = o.steps.findIndex((s) => !s.at);
  const p = o.pay_info;
  const refundedFen = o.payment?.refunded_fen ?? 0;

  return (
    <div className="r-page lf">
      <NavBar title="订单详情" />
      <div className="r-scroll">
        {error && <p className="lf-warn">没刷新到最新进度：{error}</p>}
        <div className="r-card lf-hero">
          <CatIcon category={o.category} size={52} />
          <span className="lf-t">
            <b>
              {o.service}
              <Pill tone={TONE[o.resident_status] ?? 'gray'}>{o.status_text}</Pill>
            </b>
            <small>{say(o)}</small>
            {o.overdue && <em className="lf-late">已超时，可以催一下</em>}
          </span>
        </div>

        {o.status !== 'cancelled' && (
          <ol className="r-card lf-steps">
            {o.steps.map((s, i) => (
              <li key={s.text} className={s.at ? 'on' : i === now ? 'now' : ''}>
                <i />
                <b>{s.text}</b>
                <small>{s.at ? short(s.at) : ''}</small>
              </li>
            ))}
          </ol>
        )}

        <dl className="r-card lf-facts">
          <div>
            <dt>上门</dt>
            <dd>{when(o.appointment_at)}</dd>
          </div>
          <div>
            <dt>地址</dt>
            <dd>{o.address}</dd>
          </div>
          <div>
            <dt>金额</dt>
            <dd>
              ¥{rmb(o.pay)}
              {o.discount > 0 && (
                <small>
                  {' '}
                  · {o.discount_note}，原价 ¥{rmb(o.amount)}
                </small>
              )}
            </dd>
          </div>
          {p && p.refund_due > 0 && (
            <div>
              <dt>退款</dt>
              <dd>
                {refundedFen >= Math.round(p.refund_due * 100) ? '已原路退回' : '退款处理中'} ¥{rmb(p.refund_due)}
                <small> · {p.refund_note}</small>
              </dd>
            </div>
          )}
          {o.complaint && (
            <div>
              <dt>投诉</dt>
              <dd>客服在跟进：{o.complaint.status_text}</dd>
            </div>
          )}
          {o.comment && (
            <div>
              <dt>评价</dt>
              <dd>{o.comment}</dd>
            </div>
          )}
          <div>
            <dt>单号</dt>
            <dd className="lf-no">{o.no}</dd>
          </div>
        </dl>

        {can('rate') && (
          <div className="r-card lf-rateb">
            <fieldset className="lf-stars" aria-label="打分">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  aria-pressed={n <= stars}
                  aria-label={`${n} 星`}
                  className={n <= stars ? 'on' : ''}
                  onClick={() => setStars(n)}
                >
                  <Star size={34} strokeWidth={1.6} />
                </button>
              ))}
            </fieldset>
            {stars > 0 && stars <= 2 && <p className="lf-tip">2 星及以下会转给客服，跟服务商核实后联系你</p>}
            <textarea
              className="lf-input"
              rows={2}
              maxLength={200}
              placeholder="说说这次服务（选填）"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button
              block
              disabled={!stars}
              loading={busy}
              onClick={() => run('rate', { stars, reason: text.trim() }, '谢谢你的评价')}
            >
              提交评价
            </Button>
          </div>
        )}

        {mode === 'cancel' && (
          <div className="r-card lf-form">
            <b className="lf-form-t">为什么取消？</b>
            <div className="lf-reasons">
              {CANCEL_REASONS.map((r) => (
                <button key={r} className={text === r ? 'on' : ''} onClick={() => setText(r)}>
                  {r}
                </button>
              ))}
            </div>
            {p?.cancel_refund && (
              <p className="lf-tip">
                现在取消{p.cancel_refund.amount ? `退 ¥${rmb(p.cancel_refund.amount)}` : '不扣钱'}：
                {p.cancel_refund.note}
              </p>
            )}
            <div className="lf-two">
              <Button kind="ghost" onClick={() => setMode('')}>
                再想想
              </Button>
              <Button
                kind="danger"
                disabled={!text}
                loading={busy}
                onClick={() => run('cancel', { reason: text }, '已取消')}
              >
                确认取消
              </Button>
            </div>
          </div>
        )}
        {(mode === 'redo' || mode === 'complain') && (
          <div className="r-card lf-form">
            <b className="lf-form-t">
              {mode === 'redo' ? '哪里没做好？师傅会回来返工' : '遇到了什么问题？客服会联系你'}
            </b>
            <textarea
              className="lf-input"
              rows={3}
              maxLength={200}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="lf-two">
              <Button kind="ghost" onClick={() => setMode('')}>
                算了
              </Button>
              <Button
                disabled={!text.trim()}
                loading={busy}
                onClick={() =>
                  mode === 'redo'
                    ? run('check', { passed: false, reason: text.trim() }, '已通知师傅返工')
                    : run('complain', { reason: text.trim() }, '投诉已提交，客服会联系你')
                }
              >
                提交
              </Button>
            </div>
          </div>
        )}
      </div>

      {!mode &&
        (o.status === 'unpaid' ||
          can('check') ||
          can('urge') ||
          can('cancel') ||
          (can('complain') && !can('rate'))) && (
          <div className="lf-foot lf-acts">
            {o.status === 'unpaid' && (
              <Button loading={busy} onClick={openPay}>
                <CreditCard size={18} />
                去付款 ¥{rmb(o.pay)}
              </Button>
            )}
            {can('check') && (
              <>
                <Button kind="ghost" onClick={() => setMode('redo')}>
                  <Undo2 size={18} />
                  有问题，返工
                </Button>
                <Button loading={busy} onClick={() => run('check', { passed: true }, '已验收')}>
                  <CircleCheck size={18} />
                  验收通过
                </Button>
              </>
            )}
            {can('urge') && (
              <Button kind="ghost" loading={busy} onClick={() => run('urge', {}, '已提醒服务商')}>
                <BellRing size={18} />
                催一下
              </Button>
            )}
            {can('cancel') && (
              <Button kind="ghost" onClick={() => openForm('cancel')}>
                <XCircle size={18} />
                取消订单
              </Button>
            )}
            {can('complain') && !can('check') && !can('rate') && (
              <Button kind="ghost" onClick={() => openForm('complain')}>
                <MessageSquareWarning size={18} />
                投诉
              </Button>
            )}
          </div>
        )}
      {paying && (
        <PaySheet
          payment={paying}
          onPaid={() => {
            setPaying(null);
            toast('付好了，正在派单');
            load();
          }}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
}
