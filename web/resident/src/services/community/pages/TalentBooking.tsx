// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { cancelTalentOrder, getTalentOrderPayment, listTalents, type Talent, talentOrders } from '../v5api';
import '../v5.css';
import '../sq-home.css';

const LABEL: Record<string, string> = {
  requested: '等达人确认',
  accepted: '已确认，等上门',
  done: '已完成',
  declined: '达人拒绝了这个时间',
  cancelled: '已取消',
  expired: '已过期',
};

const when = (s: string | null, e: string | null) => {
  if (!s) return '时间待定';
  const d = new Date(s);
  const p = (n: number) => String(n).padStart(2, '0');
  const start = `${p(d.getMonth() + 1)}月${p(d.getDate())}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
  return e ? `${start} – ${new Date(e).toTimeString().slice(0, 5)}` : start;
};

/** 我的预约详情（D-294）：达人信息、时间、地点、状态与沟通入口 */
export default function TalentBooking() {
  const nav = useNavigate();
  const { id } = useParams();
  const orderId = Number(id);
  const [paying, setPaying] = useState<Payment | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => talentOrders(), []);
  const [data, reload, error] = useLoad(load);
  const loadTalents = useCallback(() => listTalents(), []);
  const [talents] = useLoad<Talent[]>(loadTalents);

  const order = useMemo(() => (data?.as_buyer || []).find((o) => o.id === orderId), [data, orderId]);
  const talent = useMemo(() => (talents || []).find((t) => t.id === order?.talent_id), [talents, order]);

  const addr = (() => {
    const m = /地址：([^；;]+)/.exec(order?.note || '');
    return m ? m[1] : '本小区（面谈）';
  })();
  const expect = (() => {
    const m = /期望：([^；;]+)/.exec(order?.note || '');
    return m ? m[1] : '';
  })();

  async function cancel() {
    if (!order) return;
    try {
      await cancelTalentOrder(order.id);
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  async function pay() {
    if (!order) return;
    setMsg('');
    try {
      const info = await getTalentOrderPayment(order.id);
      if (!info.payment) {
        reload();
        setMsg('这条预约现在不用付款了，看看最新状态');
        return;
      }
      setPaying(info.payment);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="sqx detail" style={{ paddingBottom: 90 }}>
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">我的预约</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ⌂
        </button>
      </div>

      <div style={{ padding: '0 14px' }}>
        {error && <div className="empty">没取到：{error}</div>}
        {!data && !error && <div className="empty">正在加载…</div>}
        {data && !order && <div className="empty">找不到这条预约</div>}

        {order && (
          <>
            <div className="talent-hero">
              <div className="talent-hero-top">
                <div className="talent-avatar">{(talent?.skill_names?.[0] || '达').slice(0, 1)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="talent-hero-name">{talent ? talent.skill_names.join(' / ') : '邻居达人'}</div>
                  <div className="talent-hero-sub">
                    {talent ? `${talent.service_area || '本小区'} · 已服务 ${talent.service_count} 次` : ''}
                  </div>
                </div>
                {talent && (
                  <button
                    type="button"
                    className="talent-hero-btn"
                    onClick={() => nav(`/s/community/talents/orders/${order.id}/chat`)}
                  >
                    联系达人
                  </button>
                )}
              </div>
              <div className="talent-hero-tags">
                <span className="talent-pill">✅ {LABEL[order.status] || order.status}</span>
                {order.need_pay ? <span className="talent-pill">💰 待付款</span> : null}
                {talent?.rating ? <span className="talent-pill">⭐ {talent.rating}</span> : null}
                <span className="talent-pill">🏠 本小区服务</span>
              </div>
            </div>

            <div className="t-order" style={{ marginTop: 12 }}>
              <div className="t-order-row" style={{ borderTop: 0 }}>
                <span className="t-order-ico">🕐</span>
                <div>
                  <div className="t-order-lab">预约时间</div>
                  <div className="t-order-val">{when(order.slot_start, order.slot_end)}</div>
                </div>
              </div>
              <div className="t-order-row">
                <span className="t-order-ico">📍</span>
                <div>
                  <div className="t-order-lab">服务地址</div>
                  <div className="t-order-val">{addr}</div>
                </div>
              </div>
              {expect && (
                <div className="t-order-row">
                  <span className="t-order-ico">⏰</span>
                  <div>
                    <div className="t-order-lab">期望上门</div>
                    <div className="t-order-val">{expect}</div>
                  </div>
                </div>
              )}
              <div className="t-order-row">
                <span className="t-order-ico">🎁</span>
                <div>
                  <div className="t-order-lab">服务项目</div>
                  <div className="t-order-val">{talent?.intro || '本小区上门服务'}</div>
                </div>
              </div>
              <div className="t-order-row" style={{ borderBottom: 0 }}>
                <span className="t-order-ico">💰</span>
                <div>
                  <div className="t-order-lab">费用</div>
                  <div className="t-order-val">
                    ¥{((order.price_fen ?? 0) / 100).toFixed(2)}/{order.unit || talent?.price_unit || '次'}
                  </div>
                </div>
              </div>
            </div>

            {msg && <div className="empty">{msg}</div>}
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button
                type="button"
                className="t-btn ghost"
                style={{ flex: 1, height: 44 }}
                onClick={() => nav(`/s/community/talents/orders/${order.id}/chat`)}
              >
                和达人沟通
              </button>
              {order.need_pay && (
                <button type="button" className="t-btn solid" style={{ flex: 1, height: 44 }} onClick={pay}>
                  去付款 ¥{((order.price_fen ?? 0) / 100).toFixed(2)}
                </button>
              )}
              {(order.status === 'requested' || order.status === 'accepted') && (
                <button type="button" className="t-btn solid" style={{ flex: 1, height: 44 }} onClick={cancel}>
                  取消预约
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {paying && (
        <PaySheet
          payment={paying}
          onClose={() => {
            setPaying(null);
            setMsg('预约待付款，可稍后在这里继续付款');
          }}
          onPaid={() => {
            setPaying(null);
            setMsg('付款成功，等达人确认');
            reload();
          }}
        />
      )}
    </div>
  );
}
