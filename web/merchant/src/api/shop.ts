import { api } from './client';

/** 周边好店订单（D-215，docs/rules/shop.md「订单状态」）：居民在居民端下单，商户在这里接单 */
export type OrderStatus = 'new' | 'making' | 'ready' | 'done' | 'cancelled';
export type OrderAction = 'accept' | 'ready' | 'done' | 'cancel';

export interface ShopOrder {
  id: number;
  /** 「12 号」：这家门店今天第几单，居民取货时报号 */
  no: string;
  status: OrderStatus;
  status_name: string;
  mode: 'pickup' | 'delivery';
  mode_name: string;
  items: { name: string; qty: number; price_fen: number }[];
  total_fen: number;
  note: string;
  cancel_reason: string;
  cancelled_by: '' | 'resident' | 'merchant';
  created_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  done_at: string | null;
  cancelled_at: string | null;
  /** 门店名（多门店的店长用） */
  store: string;
  /** 自提「3 栋 · 尾号 1234」，送货上门带单元门牌；不给名字和完整手机号 */
  who: string;
}

export interface DayStat {
  /** 2026-11-05 */
  day: string;
  orders: number;
  revenue_fen: number;
}

/** 今天的订单 + 近 7 天（最后一天是今天）+ 今天的汇总。营业额、单数不算已取消的 */
export interface Board {
  orders: ShopOrder[];
  week: DayStat[];
  stats: {
    orders: number;
    revenue_fen: number;
    avg_fen: number;
    cancelled: number;
    delivery: number;
    /** 下单到接单平均几分钟；今天还没接过单为 null */
    accept_minutes: number | null;
    /** 单最多的小时（北京时间）；今天还没单为 null */
    peak_hour: number | null;
    top: { name: string; qty: number; revenue_fen: number }[];
    /** 和昨天同一时刻以前的单数比，涨跌（%）；昨天这时候还没单为 null */
    vs_yesterday: number | null;
  };
}

export const getBoard = () => api<Board>('/api/merchant/shop/today');

export const actOrder = (id: number, action: OrderAction, reason = '') =>
  api<ShopOrder>(`/api/merchant/shop/orders/${id}/${action}`, { method: 'POST', json: { reason } });
