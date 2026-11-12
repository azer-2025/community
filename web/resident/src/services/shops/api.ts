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
  /** 评过的评价（带商家回复）；没评过是 null */
  review: Review | null;
  /** 已完成 7 天内、还没评过 */
  can_review: boolean;
}

/** 一条评价（D-217）：店铺页给别人看，不带是谁写的 */
export interface Review {
  id: number;
  stars: number;
  text: string;
  items: string[];
  created_at: string;
  reply: string;
  reply_at: string | null;
}

export interface Rating {
  count: number;
  avg: number | null;
}

export const getShops = () => api<Shop[]>('/api/resident/shops');
export const getShop = (id: number) =>
  api<Shop & { items: Product[]; rating: Rating; reviews: Review[] }>(`/api/resident/shops/${id}`);
export const getOrders = () => api<Order[]>('/api/resident/shops/orders');
export const getOrder = (id: number) => api<Order>(`/api/resident/shops/orders/${id}`);
/** 评价完成的单：1～5 星，一句话 200 字以内（docs/rules/shop.md「评价」） */
export const reviewOrder = (id: number, stars: number, text: string) =>
  api<Order>(`/api/resident/shops/orders/${id}/review`, { method: 'POST', json: { stars, text } });
export const REVIEW_TEXT_MAX = 200;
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

/** 商户发布的营销内容（D-216，docs/rules/marketing.md）：商户确认、发布过的才有；都是 AI 写的，标「AI 生成」 */
export interface Post {
  id: number;
  store_id: number;
  store: string;
  channel: 'moments' | 'xhs' | 'douyin';
  /** 小红书笔记的标题 */
  title: string;
  body: string;
  tags: string[];
  shots: { no: number; seconds: number; scene: string; line: string }[];
  images: { id: number; url: string }[];
  ai_generated: boolean;
  published_at: string;
  /** 推给我的才有 */
  pushed_at?: string;
  opened?: boolean;
}

export const getPosts = (storeId?: number) =>
  api<Post[]>(`/api/resident/shops/posts${storeId ? `?store_id=${storeId}` : ''}`);
export const getPost = (id: number) => api<Post>(`/api/resident/shops/posts/${id}`);
export const getInbox = () => api<Post[]>('/api/resident/shops/inbox');
/** 页面上露出来的内容记一次浏览（同一天同一条只算一次）；点开看全文记一次点击 */
export const markSeen = (ids: number[]) =>
  api<{ counted: number }>('/api/resident/shops/posts/seen', { method: 'POST', json: { ids } });
export const markClick = (id: number) =>
  api<{ counted: boolean }>(`/api/resident/shops/posts/${id}/click`, { method: 'POST' });
export const getSubscribe = () => api<{ on: boolean }>('/api/resident/shops/subscribe');
export const setSubscribe = (on: boolean) =>
  api<{ on: boolean }>('/api/resident/shops/subscribe', { method: 'PUT', json: { on } });

/** 小红书正文：去掉第一行标题和最后一行话题（标题、话题单独显示） */
export function postText(p: Post): string {
  const lines = p.body.split('\n');
  if (p.title && lines[0]?.includes(p.title)) lines.shift();
  if (p.tags.length && /#/.test(lines.at(-1) ?? '')) lines.pop();
  return lines
    .join('\n')
    .replace(/^正文\s*[：:]\s*/, '')
    .trim();
}

/** 抖音脚本给居民看：只要台词，一句一行 */
export const postLines = (p: Post) => (p.shots.length ? p.shots.map((s) => s.line).join('\n') : postText(p));
