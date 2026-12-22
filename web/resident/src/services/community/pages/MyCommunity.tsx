import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import {
  type Activity,
  cancelActivity,
  listActivities,
  type MyItems,
  myItems,
  offItem,
  type TalentOrder,
  talentOrders,
} from '../v5api';
import '../v5.css';

const ITEM_STATUS: Record<string, string> = {
  pending: '待物业审核',
  rejected: '审核未通过',
  available: '在售',
  requested: '有人想要',
  agreed: '已谈好',
  sold: '已卖出',
  off: '已下架',
};
const ORDER_STATUS: Record<string, string> = {
  requested: '等卖家同意',
  agreed: '已谈好',
  sold: '已买到',
  declined: '被拒绝',
  cancelled: '已取消',
};
const TALENT_STATUS: Record<string, string> = {
  requested: '等确认',
  accepted: '已确认',
  done: '已完成',
  declined: '已拒绝',
  expired: '已过期',
  cancelled: '已取消',
};

const when = (at: string | null) => (at ? at.slice(5, 16).replace('T', ' ') : '');

/** 我的社区（P0-5）：我报名的活动、我买到的闲置、我挂的、我的约 */
export default function MyCommunity() {
  const nav = useNavigate();
  const loadActivities = useCallback(() => listActivities({ kind: 'activity', mine: true }), []);
  const loadItems = useCallback(() => myItems(), []);
  const loadOrders = useCallback(() => talentOrders(), []);
  const [busyOff, setBusyOff] = useState(0);
  const [acts, reloadActs, actsError] = useLoad<Activity[]>(loadActivities, [], true);
  const [items, , itemsError] = useLoad<MyItems>(loadItems, [], true);
  const [orders, , ordersError] = useLoad<{ as_buyer: TalentOrder[]; as_talent: TalentOrder[] }>(loadOrders, [], true);

  async function leave(id: number) {
    try {
      await cancelActivity(id);
      reloadActs();
    } catch {
      /* 取消失败就保持原样，下次进来还能看到 */
    }
  }

  const signed = (acts || []).filter((a) => a.signed);
  const orderCount = (orders?.as_buyer.length ?? 0) + (orders?.as_talent.length ?? 0);

  return (
    <>
      <NavBar title="我的社区" />
      <div className="v5-page">
        <div className="v5-h">
          我报名的活动 <small>{signed.length} 场</small>
        </div>
        {actsError && <div className="v5-card v5-muted">没取到：{actsError}</div>}
        {signed.length === 0 && <div className="v5-card v5-muted">还没报名任何活动</div>}
        {signed.map((a) => (
          <div className="v5-card" key={a.id}>
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{a.title}</div>
                <div className="v5-muted">
                  {a.waitlisted ? '候补中 · ' : ''}
                  {when(a.starts_at)} {a.place}
                </div>
              </div>
              <button type="button" className="v5-btn ghost" disabled={a.checked_in} onClick={() => leave(a.id)}>
                {a.checked_in ? '已签到' : '取消'}
              </button>
            </div>
          </div>
        ))}

        <div className="v5-h">
          我买到的闲置 <small>{items?.bought.length ?? 0} 件</small>
        </div>
        {itemsError && <div className="v5-card v5-muted">没取到：{itemsError}</div>}
        {items && items.bought.length === 0 && <div className="v5-card v5-muted">还没买过东西</div>}
        {items?.bought.map((o) => (
          <div className="v5-card" key={o.id}>
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>订单 #{o.id}</div>
                <div className="v5-muted">
                  {when(o.at)} · {ORDER_STATUS[o.status] || o.status}
                </div>
              </div>
              <button
                type="button"
                className="v5-btn ghost"
                onClick={() => nav(`/s/community/items/${o.item_id}/chat`)}
              >
                私信
              </button>
            </div>
          </div>
        ))}

        <div className="v5-h">
          我挂的闲置 <small>{items?.mine.length ?? 0} 件</small>
        </div>
        {items && items.mine.length === 0 && <div className="v5-card v5-muted">还没挂过东西</div>}
        {items?.mine.map((i) => (
          <div className="v5-card" key={i.id}>
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{i.title}</div>
                <div className="v5-muted">
                  {ITEM_STATUS[i.status] || i.status} {i.review_note} · ¥{(i.price_fen / 100).toFixed(0)}
                </div>
              </div>
              <button type="button" className="v5-btn ghost" onClick={() => nav(`/s/community/items/${i.id}/chat`)}>
                私信
              </button>
              {i.status !== 'off' && (
                <button
                  type="button"
                  className="v5-btn ghost"
                  disabled={busyOff === i.id}
                  onClick={async () => {
                    setBusyOff(i.id);
                    try {
                      await offItem(i.id);
                      window.location.reload();
                    } finally {
                      setBusyOff(0);
                    }
                  }}
                >
                  下架
                </button>
              )}
            </div>
          </div>
        ))}

        <div className="v5-h">
          我的约 <small>{orderCount} 条</small>
        </div>
        {ordersError && <div className="v5-card v5-muted">没取到：{ordersError}</div>}
        {orders && orderCount === 0 && <div className="v5-card v5-muted">还没约过达人</div>}
        {orders?.as_buyer.map((o) => (
          <div className="v5-card" key={`b${o.id}`}>
            <div className="v5-muted">
              我约的 · {when(o.slot_start)} · {TALENT_STATUS[o.status] || o.status}
            </div>
          </div>
        ))}
        {orders?.as_talent.map((o) => (
          <div className="v5-card" key={`t${o.id}`}>
            <div className="v5-row">
              <div className="v5-muted" style={{ flex: 1 }}>
                别人约我 · {when(o.slot_start)} · {TALENT_STATUS[o.status] || o.status}
              </div>
              {o.status === 'done' && (
                <button
                  type="button"
                  className="v5-btn"
                  onClick={() => nav(`/s/community/review?type=talent&id=${o.id}`)}
                >
                  评价
                </button>
              )}
              <button type="button" className="v5-btn ghost" onClick={() => nav('/s/community/talents/orders')}>
                去处理
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
