// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import {
  acceptTalentOrder,
  cancelTalentOrder,
  declineTalentOrder,
  finishTalentOrder,
  getTalentOrderPayment,
  myTalent,
  type Talent,
  type TalentOrder,
  talentOrders,
} from '../v5api';
import '../v5.css';
import '../sq-home.css';

const LABEL: Record<string, string> = {
  requested: '待接单',
  accepted: '待上门',
  done: '已完成',
  declined: '已拒绝',
  expired: '已过期',
  cancelled: '已取消',
};

const when = (s: string | null, e: string | null) => {
  if (!s) return '时间待定';
  const d = new Date(s);
  const p = (n: number) => String(n).padStart(2, '0');
  const start = `${p(d.getMonth() + 1)}月${p(d.getDate())}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
  const end = e ? new Date(e).toTimeString().slice(0, 5) : '';
  return end ? `${start} – ${end}` : start;
};

const yuan = (fen?: number) => `¥${((fen ?? 0) / 100).toFixed(2)}`;

const addrOf = (o: TalentOrder) => {
  const m = /地址：([^；;]+)/.exec(o.note || '');
  if (m) return m[1];
  return o.buyer_house || '见邻居备注';
};

/** 接单工作台（D-286）：橙色上岗卡 + 数据条 + 接单卡片，照参考图排版 */
export default function TalentOrders() {
  const nav = useNavigate();
  const [selected, setTab] = useState<'incoming' | 'doing' | 'done' | 'mine'>('incoming');
  const [msg, setMsg] = useState('');
  const [paying, setPaying] = useState<Payment | null>(null);
  const load = useCallback(() => talentOrders(), []);
  const [data, reload, error] = useLoad(load, [], true);
  const loadTalent = useCallback(() => myTalent(), []);
  const [talent, , profileError] = useLoad<Talent | null>(loadTalent, [], true);
  const approved = talent?.status === 'active' || talent?.status === 'paused';
  const tab = approved ? selected : 'mine';

  const groups = useMemo(() => {
    const t = data?.as_talent || [];
    return {
      incoming: t.filter((o) => o.status === 'requested'),
      doing: t.filter((o) => o.status === 'accepted'),
      done: t.filter((o) => ['done', 'declined', 'expired', 'cancelled'].includes(o.status)),
      mine: data?.as_buyer || [],
    };
  }, [data]);

  const stats = useMemo(() => {
    const doing = groups.doing.length;
    const done = (data?.as_talent || []).filter((o) => o.status === 'done');
    const sum = done.reduce((acc, o) => acc + (o.price_fen || 0), 0);
    return { doing, done: done.length, settled: sum };
  }, [data, groups.doing.length]);

  async function act(fn: () => Promise<unknown>, text: string) {
    setMsg('');
    try {
      await fn();
      setMsg(text);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function pay(id: number) {
    setMsg('');
    try {
      const info = await getTalentOrderPayment(id);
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

  const list = groups[tab];
  const name = talent?.intro?.split('·')[0]?.trim() || '我的服务';

  return (
    <div className="sqx detail" style={{ paddingBottom: 80 }}>
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">{approved ? '我的接单' : '我的预约'}</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ⌂
        </button>
      </div>

      <div style={{ padding: '0 14px' }}>
        {approved ? (
          <>
            <div className="talent-hero">
              <div className="talent-hero-top">
                <div className="talent-avatar">{name.slice(0, 1)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="talent-hero-name">{name}</div>
                  <div className="talent-hero-sub">
                    {talent ? `${talent.service_area || '本小区'} · 已服务 ${talent.service_count} 次` : '入驻后可接单'}
                  </div>
                </div>
                {talent && (
                  <button type="button" className="talent-hero-btn" onClick={() => nav('/s/community/talents/slots')}>
                    我的档期
                  </button>
                )}
              </div>
              <div className="talent-hero-tags">
                {profileError && <span className="talent-pill">达人资料加载失败</span>}
                <span className="talent-pill">⭐ {talent?.status_name || '待审核'}</span>
                <span className="talent-pill">🏠 {talent?.service_area || '本小区服务'}</span>
              </div>
            </div>

            <div className="talent-stats">
              <div className="talent-stat">
                <div className="num">{stats.doing}</div>
                <div className="lab">待上门</div>
              </div>
              <div className="talent-stat">
                <div className="num">{stats.done}</div>
                <div className="lab">已完成</div>
              </div>
              <div className="talent-stat">
                <div className="num accent">{yuan(stats.settled)}</div>
                <div className="lab">已完成订单金额</div>
              </div>
            </div>

            <div className="talent-sec">
              <span>接单信息（{list.length}）</span>
              <span className="talent-sec-right">按时间倒序</span>
            </div>
          </>
        ) : (
          <p role="status">
            {profileError ||
              (talent?.status === 'pending' ? '物业审核中，通过后可查看接单信息。' : '达人入驻审核通过后才可接单。')}
          </p>
        )}
        <div style={{ margin: '0 0 10px' }}>
          <AppleChipGroup
            ariaLabel="接单状态"
            variant="chips"
            layout="scroll"
            options={(
              [
                { value: 'incoming', label: '待接单', badge: groups.incoming.length },
                { value: 'doing', label: '进行中', badge: groups.doing.length },
                { value: 'done', label: '已结束', badge: groups.done.length },
                { value: 'mine', label: '我约的', badge: groups.mine.length },
              ] as const
            ).filter((opt) => approved || opt.value === 'mine')}
            value={tab}
            onChange={setTab}
          />
        </div>

        {msg && <div className="toast">{msg}</div>}
        {error && <div className="empty">没取到：{error}</div>}
        {!data && !error && <div className="empty">正在加载…</div>}
        {data && list.length === 0 && (
          <div className="empty">{tab === 'incoming' ? '还没有人约你，先把档期排出来' : '这里还没有记录'}</div>
        )}

        {list.map((o: TalentOrder) => (
          <div className="t-order" key={o.id}>
            <div className="t-order-head">
              <div className="t-order-ava">{(o.buyer_name || '邻').slice(0, 1)}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="t-order-name">{o.buyer_name || '邻居'}</div>
                <div className="t-order-sub">
                  {o.buyer_house || '本小区'} · 下单 {(o.created_at || '').slice(5, 16).replace('T', ' ')}
                </div>
              </div>
              <span className="t-order-status">
                {LABEL[o.status] || o.status}
                {o.need_pay ? ' · 待付款' : ''}
              </span>
            </div>

            <div className="t-order-row">
              <span className="t-order-ico">📍</span>
              <div>
                <div className="t-order-lab">接单地址</div>
                <div className="t-order-val">{addrOf(o)}</div>
              </div>
            </div>
            <div className="t-order-row">
              <span className="t-order-ico">🕐</span>
              <div>
                <div className="t-order-lab">接单时间</div>
                <div className="t-order-val">{when(o.slot_start, o.slot_end)}</div>
              </div>
            </div>
            <div className="t-order-row">
              <span className="t-order-ico">🎁</span>
              <div>
                <div className="t-order-lab">服务项目</div>
                <div className="t-order-val">{o.service || o.note || '本小区上门服务'}</div>
              </div>
            </div>

            <div className="t-order-foot">
              <div className="t-order-price">
                {yuan(o.price_fen)}
                <span>/{o.unit || '次'}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="t-btn ghost"
                  onClick={() => nav(`/s/community/talents/orders/${o.id}/chat`)}
                >
                  {tab === 'mine' ? '联系达人' : '联系邻居'}
                </button>
                {tab === 'incoming' && (
                  <>
                    <button
                      type="button"
                      className="t-btn ghost"
                      onClick={() => act(() => declineTalentOrder(o.id), '已拒绝')}
                    >
                      拒绝
                    </button>
                    {o.need_pay ? (
                      <span className="t-order-done">等买家付款</span>
                    ) : (
                      <button
                        type="button"
                        className="t-btn solid"
                        onClick={() => act(() => acceptTalentOrder(o.id), '已接单')}
                      >
                        接单
                      </button>
                    )}
                  </>
                )}
                {tab === 'doing' && (
                  <button
                    type="button"
                    className="t-btn solid"
                    onClick={() => act(() => finishTalentOrder(o.id), '已完成')}
                  >
                    完成接单
                  </button>
                )}
                {tab === 'done' && o.status === 'done' && <span className="t-order-done">服务已完成</span>}
                {tab === 'mine' && o.need_pay && (
                  <button type="button" className="t-btn solid" onClick={() => pay(o.id)}>
                    去付款
                  </button>
                )}
                {tab === 'mine' && (o.status === 'requested' || o.status === 'accepted') && (
                  <button
                    type="button"
                    className="t-btn ghost"
                    onClick={() => act(() => cancelTalentOrder(o.id), '已取消预约')}
                  >
                    取消预约
                  </button>
                )}
                {tab === 'mine' && o.status === 'done' && (
                  <button
                    type="button"
                    className="t-btn solid"
                    onClick={() => nav(`/s/community/review?type=talent&id=${o.id}`)}
                  >
                    去评价
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      {paying && (
        <PaySheet
          payment={paying}
          onClose={() => setPaying(null)}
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
