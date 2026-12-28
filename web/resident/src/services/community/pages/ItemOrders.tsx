// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppleChipGroup } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import {
  agreeItemOrder,
  cancelItemOrder,
  completeItemOrder,
  getItemOrderPayment,
  type MyItems,
  myItems,
  rejectItemOrder,
  relistItem,
} from '../v5api';
import '../v5.css';
import '../sq-home.css';

const LABEL: Record<string, string> = {
  pending: '待物业审核',
  rejected: '审核未通过',
  available: '在售',
  requested: '待我确认',
  agreed: '已同意',
  sold: '已成交',
  declined: '已拒绝',
  cancelled: '已取消',
};

/** 我的交易（D-273）：我卖出的（同意/拒绝/完成）+ 我买到的（评价） */
export default function ItemOrders() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const initialTab = params.get('tab');
  const [tab, setTab] = useState<'incoming' | 'bought' | 'mine'>(
    initialTab === 'mine' ? 'mine' : initialTab === 'bought' ? 'bought' : 'incoming',
  );
  const [msg, setMsg] = useState('');
  const [paying, setPaying] = useState<Payment | null>(null);
  const load = useCallback(() => myItems(), []);
  const [data, reload, error] = useLoad<MyItems>(load, [], true);

  const list = useMemo<
    {
      id: number;
      item_id: number;
      status: string;
      at?: string;
      title?: string;
      pay_status?: string;
      need_pay?: boolean;
    }[]
  >(() => {
    if (!data) return [];
    if (tab === 'incoming') return data.incoming;
    if (tab === 'bought') return data.bought;
    return data.mine.map((m) => ({
      id: m.id,
      item_id: m.id,
      status: m.status,
      title: m.title + (m.review_note ? ' · ' + m.review_note : ''),
    }));
  }, [data, tab]);

  async function act(id: number, fn: () => Promise<unknown>, text: string) {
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
      const info = await getItemOrderPayment(id);
      if (!info.payment) {
        reload();
        setMsg('这单现在不用付款了，看看最新状态');
        return;
      }
      setPaying(info.payment);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="sqx detail" style={{ paddingBottom: 70 }}>
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">我的交易</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ⌂
        </button>
      </div>

      <div style={{ padding: '0 14px' }}>
        <div style={{ margin: '0 0 10px' }}>
          <AppleChipGroup
            ariaLabel="交易分类"
            variant="track"
            fullWidth
            options={[
              { value: 'incoming', label: '我卖出的', badge: data?.incoming.length ?? 0 },
              { value: 'bought', label: '我买到的', badge: data?.bought.length ?? 0 },
              { value: 'mine', label: '我发布的', badge: data?.mine.length ?? 0 },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>

        {msg && <div className="empty">{msg}</div>}
        {error && <div className="empty">没取到：{error}</div>}
        {!data && !error && <div className="empty">正在加载…</div>}
        {data && list.length === 0 && <div className="empty">这里还没有记录</div>}

        {list.map((o) => (
          <div className="card" key={`${tab}-${o.id}`} style={{ margin: '0 0 10px' }}>
            <div className="thumb">
              <span className="badge-corner">{tab === 'mine' ? '发布' : '交易'}</span>
              <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>📦</span>
            </div>
            <div className="body">
              <div className="title">{o.title || `闲置 #${o.item_id}`}</div>
              <div className="desc">
                订单 #{o.id} · {LABEL[o.status] || o.status}
                {o.pay_status &&
                  ` · ${o.pay_status === 'unpaid' ? '待付款' : o.pay_status === 'paid' ? '已付款' : o.pay_status === 'refunded' ? '已退款' : ''}`}
              </div>
              <div className="tags">
                <span className={o.status === 'requested' ? 'tag t-mint' : 'tag'}>{LABEL[o.status] || o.status}</span>
              </div>
              <div className="bottom">
                <div>
                  <div className="price" style={{ fontSize: 15 }}>
                    {o.pay_status === 'unpaid'
                      ? '待付款'
                      : tab === 'incoming' && o.status === 'requested'
                        ? '有人想买'
                        : '—'}
                  </div>
                  <div className="poster">
                    <span className="avatar">邻</span>邻里交易
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {tab === 'incoming' && o.status === 'requested' && (
                    <>
                      {o.pay_status === 'unpaid' ? (
                        <span className="tag">等买家付款</span>
                      ) : (
                        <button
                          type="button"
                          className="chip on"
                          onClick={() => act(o.id, () => agreeItemOrder(o.id), '已同意，等对方来拿')}
                        >
                          同意
                        </button>
                      )}
                      <button
                        type="button"
                        className="chip"
                        onClick={() => act(o.id, () => rejectItemOrder(o.id), '已拒绝')}
                      >
                        拒绝
                      </button>
                    </>
                  )}
                  {tab === 'bought' && o.pay_status === 'unpaid' && (
                    <button type="button" className="chip on" onClick={() => pay(o.id)}>
                      去付款
                    </button>
                  )}
                  {tab === 'incoming' && o.status === 'agreed' && (
                    <button
                      type="button"
                      className="chip on"
                      onClick={() => act(o.id, () => completeItemOrder(o.id), '已成交')}
                    >
                      完成交易
                    </button>
                  )}
                  {tab === 'bought' && o.status === 'agreed' && (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => act(o.id, () => cancelItemOrder(o.id), '已取消')}
                    >
                      取消
                    </button>
                  )}
                  {tab === 'mine' && (
                    <button type="button" className="chip" onClick={() => nav(`/s/community/items/${o.item_id}/edit`)}>
                      编辑
                    </button>
                  )}
                  {tab === 'mine' && o.status === 'off' && (
                    <button
                      type="button"
                      className="chip on"
                      onClick={() => act(o.id, () => relistItem(o.item_id), '已提交审核')}
                    >
                      重新上架
                    </button>
                  )}
                  <button type="button" className="chip" onClick={() => nav(`/s/community/items/${o.item_id}/chat`)}>
                    留言
                  </button>
                  {tab === 'bought' && o.status === 'sold' && (
                    <button
                      type="button"
                      className="chip on"
                      onClick={() => nav(`/s/community/review?type=item&id=${o.id}`)}
                    >
                      评价
                    </button>
                  )}
                </div>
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
            setMsg('付款成功，等卖家确认');
            reload();
          }}
        />
      )}
    </div>
  );
}
