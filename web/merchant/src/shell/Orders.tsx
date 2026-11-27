import { Bike, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import type { OrderAction, OrderStatus, ShopOrder } from '../api/shop';
import { clock, fen } from './board';
import { useHome } from './home';
import { SubPage } from './Layout';
import { useToast } from './ui';

const OPEN: OrderStatus[] = ['new', 'making', 'ready'];
const STEPS = ['下单', '接单', '备好', '完成'];
const stepOf = (s: OrderStatus) => ({ new: 0, making: 1, ready: 2, done: 3, cancelled: 3 })[s];

/** 每个状态下一步按什么（按钮名和 docs/rules/shop.md「商户操作」一致）；送货上门的「备好」是出发去送 */
function nextOf(o: ShopOrder): { action: OrderAction; label: string; toast: string } | null {
  const delivery = o.mode === 'delivery';
  if (o.status === 'new') return { action: 'accept', label: '接单', toast: '已接单，居民那边看到「备货中」' };
  if (o.status === 'making')
    return {
      action: 'ready',
      label: '备好了',
      toast: delivery ? '已告诉居民正在送' : '已告诉居民可以来取了',
    };
  if (o.status === 'ready') return { action: 'done', label: delivery ? '已送到' : '已取走', toast: '这单完成了' };
  return null;
}

/** 商户取消订单的原因（居民在「我的订单」里看得到），点一个就取消 */
const REASONS = ['今天卖完了', '店里太忙，接不过来', '送不到这个地址', '居民要求取消'];

/**
 * 接单管理：进行中 / 已完成两栏，最上面一单展开带进度。订单是居民在居民端「周边好店」下的真订单（D-215），
 * 外壳每 15 秒读一次；接单、备好、完成、取消调接口，居民那边马上能看到。
 */
export function Orders({ back }: { back: () => void }) {
  const { board, boardError, act } = useHome();
  const toast = useToast();
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [busy, setBusy] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState<ShopOrder | null>(null);
  const all = board?.orders ?? [];
  // 进行中的按下单时间从早到晚，先下的先做；已完成的新的在前
  const items = all
    .filter((o) => (tab === 'open') === OPEN.includes(o.status))
    .sort((a, b) => (tab === 'open' ? 1 : -1) * a.created_at.localeCompare(b.created_at));
  const openCount = all.filter((o) => OPEN.includes(o.status)).length;
  const multi = new Set(all.map((o) => o.store)).size > 1;

  const run = (o: ShopOrder, action: OrderAction, done: string, reason = '') => {
    setBusy(o.id);
    act(o, action, reason).then(
      () => {
        setBusy(null);
        toast(done);
      },
      (e: unknown) => {
        setBusy(null);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };

  return (
    <SubPage title="接单管理" back={back}>
      <div className="dm-seg">
        <button className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>
          进行中 {openCount || ''}
        </button>
        <button className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>
          已完成
        </button>
      </div>
      {boardError && <div className="dm-banner">订单没读出来：{boardError}</div>}
      <div className="dm-tkl">
        {!board && !boardError && <i className="sk mc-ord-sk" />}
        {board && items.length === 0 && (
          <div className="dm-empty">
            {tab === 'open' ? '现在没有要处理的订单，居民在「周边好店」下单后会出现在这里' : '今天还没有完成的订单'}
          </div>
        )}
        {items.map((o, i) => {
          const big = tab === 'open' && i === 0;
          const step = stepOf(o.status);
          const next = nextOf(o);
          return (
            <div key={o.id} className={`dm-tk${big ? ' big' : ''}`}>
              <div className="dm-tk-h">
                <span className={`dm-st ${OPEN.includes(o.status) ? 'o' : 'g'}`}>{o.status_name}</span>
                <span className="dm-mute">
                  {multi && `${o.store} · `}
                  {o.no} · {clock(o.created_at)}
                </span>
              </div>
              <b>{o.items.map((x) => `${x.name}×${x.qty}`).join('、')}</b>
              <small className="mc-ord-who">
                {o.mode === 'delivery' ? <Bike size={14} /> : <Store size={14} />}
                {o.mode_name} · {o.who} · {fen(o.pay_fen)}
              </small>
              {o.pay_status !== 'none' && (
                <small className={`mc-ord-note${o.pay_status === 'unpaid' ? ' mc-warn' : ''}`}>
                  {o.pay_status === 'unpaid' && '还没付款：居民付了才能接单'}
                  {o.pay_status === 'paid' && `线上已付 ${fen(o.pay_fen)}${o.pay_no ? ` · ${o.pay_no}` : ''}`}
                  {o.pay_status === 'refunded' && `已原路退款 ${fen(o.refunded_fen)}`}
                </small>
              )}
              {o.coupon && (
                <small className="mc-ord-note">
                  用了券：{o.coupon}，商品 {fen(o.total_fen)}，实付 {fen(o.pay_fen)}
                </small>
              )}
              {o.note && <small className="mc-ord-note">备注：{o.note}</small>}
              {o.status === 'cancelled' && (
                <small className="mc-ord-note">
                  {o.cancelled_by === 'resident' ? '居民取消了' : `已取消：${o.cancel_reason}`}
                </small>
              )}
              {big && (
                <div className="dm-tl">
                  {STEPS.map((s, k) => (
                    <span key={s} className={`dm-tl-s${k <= step ? ' d' : ''}${k === step ? ' cur' : ''}`}>
                      {k > 0 && <i className="dm-tl-ln" />}
                      <i className="dm-tl-dot" />
                      {s}
                    </span>
                  ))}
                </div>
              )}
              {next && (
                <div className="dm-two">
                  {o.status !== 'ready' && (
                    <button className="dm-btn dm-btn-l" disabled={busy === o.id} onClick={() => setCancelling(o)}>
                      {o.status === 'new' ? '拒单' : '取消'}
                    </button>
                  )}
                  <button
                    className="dm-btn"
                    disabled={busy === o.id || (o.status === 'new' && o.pay_status === 'unpaid')}
                    onClick={() => run(o, next.action, next.toast)}
                  >
                    {o.status === 'new' && o.pay_status === 'unpaid' ? '等居民付款' : next.label}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {cancelling && (
        <CancelSheet
          order={cancelling}
          onClose={() => setCancelling(null)}
          onPick={(reason) => {
            run(cancelling, 'cancel', '已取消，居民会看到原因', reason);
            setCancelling(null);
          }}
        />
      )}
    </SubPage>
  );
}

/** 取消订单：选一个原因，居民在「我的订单」里看得到 */
function CancelSheet({
  order,
  onClose,
  onPick,
}: {
  order: ShopOrder;
  onClose: () => void;
  onPick: (reason: string) => void;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <>
      <button aria-label="关闭" className={`dm-dim${shown ? ' on' : ''}`} onClick={onClose} />
      <div className="dm-sheet mc-cancel" style={shown ? { transform: 'translateY(0)' } : undefined}>
        <div className="dm-grab-area">
          <div className="dm-grab" />
          <h3>{order.status === 'new' ? '拒掉' : '取消'}这一单</h3>
          <div className="dm-sheet-st">
            {order.no} · {fen(order.pay_fen)}，选个原因告诉居民
          </div>
        </div>
        <div className="dm-group mc-cancel-rs">
          {REASONS.map((r) => (
            <button key={r} className="dm-row" onClick={() => onPick(r)}>
              <span className="dm-tx">
                <b>{r}</b>
              </span>
            </button>
          ))}
        </div>
        <button className="dm-btn dm-btn-l mc-cancel-no" onClick={onClose}>
          先不取消
        </button>
      </div>
    </>
  );
}
