import { api } from '../../api/client';
import type { Payment } from '../../pay/api';

/**
 * 生活助手（D-115、D-212、D-230）：服务、单价、时段、订单都在运营端，中台 /api/life/* 校验居民身份后转调；
 * 付款、退款走中台支付（业务类型 life）。
 */

export interface Offer {
  off: number;
  note: string;
  label: string;
  pay: number;
}

export interface LifeService {
  service: string;
  category: string;
  price: number;
  unit: string;
  minutes: number;
  available: boolean;
  providers: { name: string; rating: number }[];
  rating: number | null;
  offer: Offer | null;
}

export interface Catalog {
  community: string;
  categories: string[];
  items: LifeService[];
}

export type Sort = '' | 'rating' | 'price_asc' | 'price_desc';

export interface Compare {
  category: string;
  services: { service: string; price: number; pay: number; offer: string | null; minutes: number; per_hour: number }[];
  providers: {
    name: string;
    rating: number;
    orders: number;
    good_rate: number | null;
    busy: boolean;
    trial: boolean;
    reviews: { stars: number; text: string; who: string; on: string }[];
  }[];
}

export interface Slot {
  at: string;
  hour: number;
  capacity: number;
  left: number;
  ok: boolean;
  reason: string;
}

export type Act = 'cancel' | 'urge' | 'check' | 'rate' | 'complain';

export interface PayInfo {
  to_pay: number;
  paid: number;
  paid_at: string | null;
  refund_due: number;
  refund_note: string;
  refunded: number;
  refunded_at: string | null;
  cancel_refund: { amount: number; note: string } | null;
}

export interface LifeOrder {
  no: string;
  service: string;
  category: string;
  amount: number;
  discount: number;
  discount_note: string;
  pay: number;
  status: string;
  status_text: string;
  resident_status: string;
  provider: string | null;
  address: string;
  appointment_at: string;
  created_at: string;
  overdue: boolean;
  urges: number;
  rating: number | null;
  comment: string;
  cancel_reason: string;
  steps: { text: string; at: string | null }[];
  actions: Act[];
  complaint: { status: string; status_text: string } | null;
  pay_info: PayInfo | null;
  /** 中台的支付单：付好没有、退了多少 */
  payment?: { no: string; status: string; amount_fen: number; refunded_fen: number; expires_at: string } | null;
}

export interface Benefits {
  account: string;
  level: string;
  level_name: string;
  cards: { level: string; name: string; discount: number; categories: string[]; end_on: string }[];
  coupons: {
    id: number;
    status: 'issued' | 'claimed';
    name: string;
    kind: string;
    kind_text: string;
    face: string;
    rule: string;
    until: string;
  }[];
}

export const getServices = (sort: Sort = '') => api<Catalog>(`/api/life/services?sort=${sort}`);
export const getCompare = (category: string) =>
  api<Compare>(`/api/life/compare?category=${encodeURIComponent(category)}`);
export const getSlots = (service: string, day: string) =>
  api<{ day: string; slots: Slot[] }>(`/api/life/slots?service=${encodeURIComponent(service)}&day=${day}`);
export const getDays = (service: string) =>
  api<{ days: { day: string; open: number }[] }>(`/api/life/slots?service=${encodeURIComponent(service)}`);
export const getBenefits = () => api<Benefits>('/api/life/benefits');
export const claimCoupon = (id: number) => api<Benefits>(`/api/life/coupons/${id}/claim`, { method: 'POST' });
export const book = (service: string, at: string) =>
  api<{ order: LifeOrder; pay: Payment }>('/api/life/orders', {
    method: 'POST',
    json: { service, appointment_at: at },
  });
export const getOrderPay = (no: string) => api<Payment>(`/api/life/orders/${no}/pay`);
export const listOrders = () => api<{ items: LifeOrder[] }>('/api/life/orders');
export const getOrder = (no: string) => api<LifeOrder>(`/api/life/orders/${no}`);
export const act = (no: string, a: Act, body: { reason?: string; passed?: boolean; stars?: number } = {}) =>
  api<LifeOrder>(`/api/life/orders/${no}/${a}`, { method: 'POST', json: body });

/** 订单还在走流程：页面开着时隔几秒刷新，服务商那边一动这里就跟着变 */
export const ACTIVE = new Set(['unpaid', 'created', 'dispatched', 'accepted', 'serving', 'finished', 'checked']);

export const rmb = (n: number) => String(+n.toFixed(2));
export const minutesText = (m: number) => (m >= 60 ? `约 ${+(m / 60).toFixed(1)} 小时` : `约 ${m} 分钟`);
const WEEK = '日一二三四五六';
/** 换成北京时间的各个字段（手机时区不是北京时间也按北京时间显示） */
function cn(iso: string) {
  const d = new Date(new Date(iso).getTime() + 8 * 3600_000);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: WEEK[d.getUTCDay()], hm };
}
/** 「11月12日 周三 10:00」 */
export function when(iso: string): string {
  const t = cn(iso);
  return `${t.m}月${t.d}日 周${t.w} ${t.hm}`;
}
/** 「11/12 10:00」 */
export function short(iso: string): string {
  const t = cn(iso);
  return `${t.m}/${t.d} ${t.hm}`;
}
