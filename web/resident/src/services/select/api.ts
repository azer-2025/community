import { api } from '../../api/client';

/** 社区优选（A，D-146）：接口见 backend/app/routers/select.py，规则见 docs/rules/select.md。 */
export const BASE = '/s/select';
const A = '/api/select';

export interface Meta {
  categories: Record<string, string>;
  festivals: Record<string, string>;
  ways: Record<string, string>;
  delivery_note: string;
  pickup_point: string;
  pickup_hours: string;
  cutoff_hour: number;
  batch: { cutoff_at: string; pickup_on: string };
  pay: string;
  limits: {
    qty: number;
    title: number;
    intro: number;
    target_min: number;
    target_max: number;
    price_max: number;
    days_max: number;
    hours_min: number;
    join_qty: number;
  };
}

export type Way = 'pickup' | 'delivery';

export interface Product {
  id: number;
  kind: 'daily' | 'gift';
  name: string;
  emoji: string;
  color: string;
  category: string;
  category_text: string;
  festival: string;
  festival_text: string;
  spec: string;
  price: number;
  orig_price: number;
  stock: number;
  booked: number;
  left: number;
  cutoff_at: string;
  pickup_on: string;
  ways: { key: Way; text: string }[];
  place: string;
  has_origin: boolean;
}

export interface Origin {
  place: string;
  farm: string;
  farmer: string;
  story: string;
  made_kind: string;
  made_on: string;
  lab: string;
  report_no: string;
  checks: { item: string; result: string }[];
  verdict: string;
  steps: { step: string; at: string; text: string }[];
}

export interface ProductDetail extends Product {
  intro: string;
  contents: string[];
  origin: Origin | null;
  pickup_point: string;
  pickup_hours: string;
  pay: string;
}

export interface OriginBrief extends Product {
  origin: Pick<Origin, 'place' | 'farm' | 'made_kind' | 'made_on' | 'verdict'>;
}

export interface OriginDetail extends Product {
  origin: Origin;
}

export type OrderStatus = 'booked' | 'arrived' | 'picked' | 'cancelled';

export interface Order {
  id: number;
  product_id: number;
  kind: 'daily' | 'gift';
  name: string;
  emoji: string;
  color: string;
  spec: string;
  qty: number;
  price: number;
  amount: number;
  way: Way;
  way_text: string;
  place: string;
  cutoff_at: string;
  pickup_on: string;
  pickup_hours: string;
  status: OrderStatus;
  status_text: string;
  can_cancel: boolean;
  created_at: string;
}

export interface JoinLine {
  no: number;
  name: string;
  building: string;
  qty: number;
  mine: boolean;
  starter: boolean;
  at: string;
}

export interface Group {
  id: number;
  title: string;
  emoji: string;
  price: number;
  unit: string;
  target: number;
  people: number;
  total_qty: number;
  deadline: string;
  closed: boolean;
  intro: string;
  status: 'open' | 'formed' | 'failed';
  status_text: string;
  starter: { name: string; building: string };
  starter_me: boolean;
  my_qty: number;
  created_at: string;
  /** 列表里只有前 3 个，详情里是全部 */
  joins: JoinLine[];
}

export interface GroupBody {
  title: string;
  price: number;
  unit: string;
  target: number;
  /** 北京时间，不带时区，如 2026-11-20T20:00 */
  deadline: string;
  intro: string;
  emoji: string;
  qty: number;
}

export const getMeta = () => api<Meta>(`${A}/meta`);
export function listProducts(kind: 'daily' | 'gift', filter: { category?: string; festival?: string } = {}) {
  const q = new URLSearchParams({ kind });
  if (filter.category) q.set('category', filter.category);
  if (filter.festival) q.set('festival', filter.festival);
  return api<{ items: Product[] }>(`${A}/products?${q}`);
}
export const getProduct = (id: number) => api<ProductDetail>(`${A}/products/${id}`);
export const listOrigins = () => api<{ items: OriginBrief[] }>(`${A}/origins`);
export const getOrigin = (id: number) => api<OriginDetail>(`${A}/origins/${id}`);

export const placeOrders = (items: { product_id: number; qty: number }[], way: Way = 'pickup') =>
  api<{ orders: Order[]; pay: string }>(`${A}/orders`, { method: 'POST', json: { items, way } });
export const cancelOrder = (id: number) => api<Order>(`${A}/orders/${id}/cancel`, { method: 'POST' });
export const getMine = () => api<{ orders: Order[]; groups: Group[]; pay: string }>(`${A}/mine`);

export const listGroups = () => api<{ items: Group[] }>(`${A}/groups`);
export const getGroup = (id: number) => api<Group>(`${A}/groups/${id}`);
export const createGroup = (body: GroupBody) => api<Group>(`${A}/groups`, { method: 'POST', json: body });
export const joinGroup = (id: number, qty: number) =>
  api<Group>(`${A}/groups/${id}/join`, { method: 'POST', json: { qty } });
export const withdrawGroup = (id: number) => api<Group>(`${A}/groups/${id}/withdraw`, { method: 'POST' });
