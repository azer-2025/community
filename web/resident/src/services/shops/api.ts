import { api } from '../../api/client';

/** 周边好店接口（backend/app/routers/shops.py，D-215）：附近的店、店里的商品、下单、我的订单。 */

export interface Shop {
  id: number;
  name: string;
  /** 经营类别：餐饮、生鲜、理发美容…… */
  category: string;
  address: string;
  phone: string;
  /** 营业时间，如「06:00–13:00」 */
  hours: string;
  /** 现在能下单：没暂停营业、在营业时间里 */
  open_now: boolean;
  /** 商户设了暂停营业 */
  paused: boolean;
  /** 能买的商品数 */
  products: number;
}

export interface Product {
  id: number;
  name: string;
  category: string;
  price_fen: number;
}

export type OrderStatus = 'new' | 'making' | 'ready' | 'done' | 'cancelled';
export type Mode = 'pickup' | 'delivery';

export interface Order {
  id: number;
  /** 「12 号」：取货时报号 */
  no: string;
  status: OrderStatus;
  status_name: string;
  mode: Mode;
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
  store: { id: number; name: string; address: string; phone: string };
  can_cancel: boolean;
}

export const getShops = () => api<Shop[]>('/api/resident/shops');
export const getShop = (id: number) => api<Shop & { items: Product[] }>(`/api/resident/shops/${id}`);
export const getOrders = () => api<Order[]>('/api/resident/shops/orders');
export const getOrder = (id: number) => api<Order>(`/api/resident/shops/orders/${id}`);
export const cancelOrder = (id: number) => api<Order>(`/api/resident/shops/orders/${id}/cancel`, { method: 'POST' });
export const placeOrder = (store: number, items: { product_id: number; qty: number }[], mode: Mode, note: string) =>
  api<Order>(`/api/resident/shops/${store}/orders`, { method: 'POST', json: { items, mode, note } });

/** 分 → 「¥12.5」 */
export function yuan(fen: number): string {
  const v = fen / 100;
  return `¥${Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, '')}`;
}

/** 进行中的单：待接单、备货中、已备好 */
export const OPEN: OrderStatus[] = ['new', 'making', 'ready'];

/** 给居民看的一句话：现在到哪一步了 */
export function stateLine(o: Order): string {
  const pickup = o.mode === 'pickup';
  switch (o.status) {
    case 'new':
      return '等商家接单';
    case 'making':
      return pickup ? '商家在备货，备好了告诉您' : '商家在备货，备好了就送过去';
    case 'ready':
      return pickup ? `备好了，到店报「${o.no}」取货` : '商家正在送过来';
    case 'done':
      return '已完成';
    default:
      return o.cancelled_by === 'merchant' ? `商家取消了：${o.cancel_reason}` : '您取消了这一单';
  }
}
