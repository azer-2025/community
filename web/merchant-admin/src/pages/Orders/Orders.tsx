import { useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { actOrder, type Board, getBoard, type OrderAction, type ShopOrder } from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import { Badge, Card, Empty, Loading, Modal, PageHead, Presence, Segmented, useLoad, useToast } from '../../components';
import { fmtClock } from '../../format';
import { money } from '../../money';
import './orders.css';

const OPEN = new Set(['new', 'making', 'ready']);
const REASONS = ['今天卖完了', '店里太忙，接不过来', '送不到这个地址', '居民要求取消'];

function nextOf(o: ShopOrder): { action: OrderAction; label: string } | null {
  const delivery = o.mode === 'delivery';
  if (o.status === 'new') return { action: 'accept', label: '接单' };
  if (o.status === 'making') return { action: 'ready', label: delivery ? '出发送货' : '备好了' };
  if (o.status === 'ready') return { action: 'done', label: delivery ? '已送到' : '已取走' };
  return null;
}

/** 订单履约：居民在周边好店下单，商户在这里接单、备货、完成或取消。 */
export default function Orders() {
  const toast = useToast();
  const [board, reload, error] = useLoad<Board>(getBoard, []);
  useShopLive(reload);
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [busy, setBusy] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState<ShopOrder | null>(null);
  const [reason, setReason] = useState('');

  const orders = board?.orders ?? [];
  const items = useMemo(
    () =>
      orders
        .filter((o) => (tab === 'open') === OPEN.has(o.status))
        .sort((a, b) => (tab === 'open' ? 1 : -1) * a.created_at.localeCompare(b.created_at)),
    [orders, tab],
  );
  const openCount = orders.filter((o) => OPEN.has(o.status)).length;
  const multi = new Set(orders.map((o) => o.store)).size > 1;

  const run = (o: ShopOrder, action: OrderAction, done: string, cancelReason = '') => {
    setBusy(o.id);
    actOrder(o.id, action, cancelReason).then(
      () => {
        setBusy(null);
        toast(done);
        reload();
      },
      (e: unknown) => {
        setBusy(null);
        toast(e instanceof ApiError ? e.message : '操作没有成功', 'err');
      },
    );
  };

  if (!board) {
    if (error)
      return (
        <div className="page">
          <PageHead title="订单履约" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  return (
    <div className="page">
      <PageHead
        title="订单履约"
        sub={`今天的订单 ${orders.length} 单，进行中 ${openCount} 单；居民下单、取消和商户操作会实时同步。`}
        actions={
          <button className="btn" onClick={reload}>
            刷新
          </button>
        }
      />

      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'open', label: `进行中${openCount ? ` ${openCount}` : ''}` },
            { value: 'done', label: '已完成 / 已取消' },
          ]}
        />
      </div>

      <Card pad={false}>
        {items.length === 0 ? (
          <Empty>{tab === 'open' ? '现在没有要处理的订单' : '今天还没有完成或取消的订单'}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table order-table">
              <thead>
                <tr>
                  <th>订单</th>
                  <th>内容</th>
                  <th>顾客</th>
                  <th>金额</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((o) => {
                  const next = nextOf(o);
                  return (
                    <tr key={o.id}>
                      <td>
                        <b>{o.no}</b>
                        <div className="sub">{fmtClock(o.created_at)}</div>
                      </td>
                      <td>
                        {o.items.map((x) => `${x.name}×${x.qty}`).join('、')}
                        {o.note && <div className="sub">备注：{o.note}</div>}
                        {o.coupon && (
                          <div className="sub">
                            用了券 {o.coupon}，商品 {money(o.total_fen)}
                          </div>
                        )}
                      </td>
                      <td>
                        <Badge>{o.mode_name}</Badge>
                        <div className="sub">
                          {multi ? `${o.store} · ` : ''}
                          {o.who}
                        </div>
                      </td>
                      <td>
                        <b>{money(o.pay_fen)}</b>
                        {o.pay_status !== 'none' && (
                          <div className={`sub${o.pay_status === 'unpaid' ? ' red' : ''}`}>{o.pay_status_name}</div>
                        )}
                      </td>
                      <td>
                        <Badge tone={statusTone(o.status)} dot>
                          {o.status_name}
                        </Badge>
                        {o.status === 'cancelled' && (
                          <div className="sub">
                            {o.cancelled_by === 'resident' ? '居民取消' : `取消：${o.cancel_reason}`}
                          </div>
                        )}
                      </td>
                      <td className="order-actions">
                        {OPEN.has(o.status) && (
                          <>
                            {o.status !== 'ready' && (
                              <button className="btn sm" disabled={busy === o.id} onClick={() => setCancelling(o)}>
                                取消
                              </button>
                            )}
                            {next && (
                              <button
                                className="btn sm primary"
                                disabled={busy === o.id || (o.status === 'new' && o.pay_status === 'unpaid')}
                                onClick={() =>
                                  run(
                                    o,
                                    next.action,
                                    next.action === 'accept' ? '已接单' : '已更新，居民那边马上能看到',
                                  )
                                }
                              >
                                {o.status === 'new' && o.pay_status === 'unpaid' ? '等居民付款' : next.label}
                              </button>
                            )}
                          </>
                        )}
                        {!OPEN.has(o.status) && <span className="muted small">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Presence>
        {cancelling && (
          <Modal
            title={`取消 ${cancelling.no}`}
            onClose={() => setCancelling(null)}
            footer={
              <>
                <button className="btn" onClick={() => setCancelling(null)}>
                  再想想
                </button>
                <button
                  className="btn danger"
                  disabled={!reason.trim() || busy === cancelling.id}
                  onClick={() => {
                    run(cancelling, 'cancel', '已取消，居民会看到原因', reason.trim());
                    setCancelling(null);
                    setReason('');
                  }}
                >
                  确认取消
                </button>
              </>
            }
          >
            <p className="muted">取消的原因居民在「我的订单」里看得到，线上已付的会原路退回。</p>
            <div className="chips order-reasons">
              {REASONS.map((r) => (
                <button
                  type="button"
                  key={r}
                  className={`chip${reason === r ? ' on' : ''}`}
                  onClick={() => setReason(r)}
                >
                  {r}
                </button>
              ))}
            </div>
            <textarea
              className="input order-reason-input"
              placeholder="也可以自己写原因（不给居民看）"
              maxLength={100}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function statusTone(status: string): 'blue' | 'orange' | 'green' | 'red' | 'brand' {
  if (status === 'new') return 'orange';
  if (status === 'making') return 'blue';
  if (status === 'ready') return 'brand';
  if (status === 'done') return 'green';
  return 'red';
}
