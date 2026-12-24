import { api } from '../../api/client';
import type { Payment } from '../../pay/api';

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
  /** 店长拍的商品照片（缩略图临时链接，D-225）；没拍过是 null */
  thumb: string | null;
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
  /** 商品金额 */
  total_fen: number;
  /** 券减了多少（D-219）；实付 = 商品金额 − 券 */
  discount_fen: number;
  pay_fen: number;
  /** 线上收款（D-235，docs/rules/shop.md「线上支付」）：线下付的门店一直是 none，不用管付款 */
  pay_status: 'none' | 'unpaid' | 'paid' | 'refunded';
  pay_status_name: string;
  pay_no: string;
  refunded_fen: number;
  paid_at: string | null;
  /** 这单要线上付、还没付：订单页显示「去付款」 */
  need_pay: boolean;
  /** 用的券「满 30 减 5」，没用券是空的 */
  coupon: string;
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
  /** 从哪来（D-224）：shop 在周边好店线上下单 / nearby 在「社区 → 附近」到店买单 */
  source: 'shop' | 'nearby';
  source_name: string;
  stars: number;
  text: string;
  /** 买了什么；到店买单的没有 */
  items: string[];
  /** 到店买单的评价可以配图 */
  photos: { url: string; thumb: string }[];
  created_at: string;
  reply: string;
  reply_at: string | null;
}

export interface Rating {
  count: number;
  avg: number | null;
}

export interface ShopGood {
  id: number;
  name: string;
  category: string;
  price_fen: number;
  /** 商品封面大图、缩略图；店长没拍过为空 */
  photo: string | null;
  thumb: string | null;
  description: string;
  store: { id: number; name: string; address: string; open_now: boolean };
}

/** 社区优选商品详情：对应门店、轮播图、实时订单（名字已脱敏、位置只到楼栋）、邻居点评和详情描述。 */
export interface ShopProductDetail extends ShopGood {
  /** 封面 + 商户另加的轮播图，按顺序 */
  photos: { photo: string; thumb: string | null }[];
  /** 最近 7 天买过的人（去重人数），订单列表最多 10 条 */
  order_count: number;
  recent_orders: { id: number; who: string; place: string; qty: number; created_at: string }[];
  rating: Rating;
  /** 这个商品最近一年的评价，最多 10 条，不带居民姓名和楼栋 */
  reviews: Review[];
}

export const getShops = () => api<Shop[]>('/api/resident/shops');
/** 社区优选里的「社区商家」货架：周边好店在售商品，新的在前；点击进门店下单。 */
export const getShopGoods = (limit = 24) => api<ShopGood[]>(`/api/resident/shops/products?limit=${limit}`);
export const getShopGood = (id: number) => api<ShopProductDetail>(`/api/resident/shops/products/${id}`);
export const getShop = (id: number) =>
  api<
    Shop & {
      items: Product[];
      /** 评分、评价两处合起来（线上下单、到店买单，D-224），和「社区 → 附近」这家店的一样 */
      rating: Rating;
      reviews: Review[];
      coupons: StoreCoupon[];
      booking: StoreBooking;
      /** 这家店在「社区 → 附近」的店铺页（到店买单、看大家说）；没有就是 null */
      nearby_shop_id: number | null;
      /** 线上付（D-235）：下单就要付钱，付了商家才能接单；offline 是取货、送到时付 */
      pay_mode: 'offline' | 'online';
    }
  >(`/api/resident/shops/${id}`);
export const getOrders = () => api<Order[]>('/api/resident/shops/orders');
export const getOrder = (id: number) => api<Order>(`/api/resident/shops/orders/${id}`);
/** 评价完成的单：1～5 星，一句话 200 字以内（docs/rules/shop.md「评价」） */
export const reviewOrder = (id: number, stars: number, text: string) =>
  api<Order>(`/api/resident/shops/orders/${id}/review`, { method: 'POST', json: { stars, text } });
export const REVIEW_TEXT_MAX = 200;
export const cancelOrder = (id: number) => api<Order>(`/api/resident/shops/orders/${id}/cancel`, { method: 'POST' });
export const placeOrder = (store: number, items: { product_id: number; qty: number }[], mode: Mode, note: string) =>
  api<Order>(`/api/resident/shops/${store}/orders`, { method: 'POST', json: { items, mode, note } });

/** 拿这单的收银台（线上付的门店下单后、订单页「去付款」）：返回收银台信息，付不付由 PaySheet 做 */
export const getOrderPayment = (id: number) =>
  api<{
    pay_status: 'none' | 'unpaid' | 'paid' | 'refunded';
    pay_no?: string;
    amount_fen?: number;
    expires_at?: string;
    /** 模拟支付给确认地址；微信支付由 PaySheet 走 JSAPI / H5 / App 收银台 */
    prepay: Payment['prepay'] | null;
  }>(`/api/resident/shops/orders/${id}/payment`);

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

/** 店铺页上的一种券（D-219，docs/rules/shop.md「优惠券」）：商家出钱的满减券，一种券每人领一张 */
export interface StoreCoupon {
  id: number;
  /** 「满 30 减 5」「无门槛减 3」 */
  rule: string;
  threshold_fen: number;
  cut_fen: number;
  /** 哪家门店能用，「全部门店」是这个商家的每家店都能用 */
  store: string;
  start_on: string;
  end_on: string;
  /** 还剩几张能领 */
  left: number;
  /** none 没领 / usable 领了能用 / used 领了已经用掉 */
  mine: 'none' | 'usable' | 'used';
}

/** 我领过的一张券 */
export interface MyCoupon {
  id: number;
  coupon_id: number;
  rule: string;
  /** 去哪家店用；商家不能用了是 null */
  store_id: number | null;
  store: string;
  start_on: string;
  end_on: string;
  state: 'usable' | 'used' | 'expired';
}

export const claimCoupon = (id: number) =>
  api<StoreCoupon>(`/api/resident/shops/coupons/${id}/claim`, { method: 'POST' });
export const getMyCoupons = () => api<MyCoupon[]>('/api/resident/shops/coupons');

/** 用券后至少付 0.01 元（PAY_MIN_FEN） */
const PAY_MIN_FEN = 1;

/**
 * 下单前先算会用哪张券：领了能用的里省钱最多的一张，一样多的先用快到期的（和中台下单时自动用券一样）。
 * 提交以后以中台算的为准。
 */
export function bestCoupon(coupons: StoreCoupon[], total: number): { coupon: StoreCoupon | null; off: number } {
  let best: { coupon: StoreCoupon | null; off: number } = { coupon: null, off: 0 };
  const mine = coupons
    .filter((c) => c.mine === 'usable')
    .sort((a, b) => a.end_on.localeCompare(b.end_on) || a.id - b.id);
  for (const c of mine) {
    const off = total < c.threshold_fen ? 0 : Math.max(0, Math.min(c.cut_fen, total - PAY_MIN_FEN));
    if (off > best.off) best = { coupon: c, off };
  }
  return best;
}

/** 「2026-11-05」→「11月5日」 */
export const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
/** 手机上的今天、明天（2026-11-16），和接口给的日期比 */
function isoDay(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 「今天」「明天」「11月18日」 */
export const dayWord = (iso: string) => (iso === isoDay(0) ? '今天' : iso === isoDay(1) ? '明天' : md(iso));

/** 邻里社区里跟这家店有关的帖子（D-220）：店家以门店身份发的、居民发帖时提到这家店的。点进去是邻里社区的帖子页。 */
export interface StoreTalk {
  id: number;
  title: string;
  author: { nickname: string; store_id?: number };
  cover: { url: string; w: number; h: number } | null;
  likes: number;
  comments: number;
}
export const COMMUNITY_POST = '/s/community/post';
export const getStoreTalk = (storeId: number) =>
  api<{ items: StoreTalk[] }>(`/api/community/posts?kind=note&store_id=${storeId}`);

/** 预约排号（D-222，docs/rules/shop.md「预约排号」）：门店开了排号就能取号，开了预约就能约时段 */
export interface MyTicket {
  id: number;
  no: number;
  status: 'waiting' | 'called';
  status_name: string;
  /** 前面还有几位在排 */
  ahead: number;
}
export interface MyBooking {
  id: number;
  day: string;
  slot: string;
  note: string;
  /** 店铺页只列「已预约」和被店里取消的（带原因）；「我的预约排号」里以前的还有到店、没来 */
  status: 'booked' | 'arrived' | 'no_show' | 'cancelled';
  /** 谁取消的：resident 自己 / merchant 店里 */
  cancelled_by: '' | 'resident' | 'merchant';
  status_name: string;
  cancel_reason: string;
  store: { id: number; name: string };
}
export interface StoreBooking {
  queue_on: boolean;
  booking_on: boolean;
  /** 现在几位在排 */
  waiting: number;
  my_ticket: MyTicket | null;
  my_bookings: MyBooking[];
  /** 能约的日子（开了预约才有） */
  days: string[];
}
export interface Slot {
  slot: string;
  left: number;
  past: boolean;
}
const SB = '/api/resident/shops';
export const takeNumber = (store: number) => api<StoreBooking>(`${SB}/${store}/queue`, { method: 'POST' });
export const leaveQueue = (id: number) => api<StoreBooking>(`${SB}/queue/${id}/cancel`, { method: 'POST' });
export const getSlots = (store: number, day: string) => api<Slot[]>(`${SB}/${store}/slots?day=${day}`);
export const bookSlot = (store: number, day: string, slot: string, note: string) =>
  api<StoreBooking>(`${SB}/${store}/bookings`, { method: 'POST', json: { day, slot, note } });
export const cancelBooking = (id: number) => api<StoreBooking>(`${SB}/bookings/${id}/cancel`, { method: 'POST' });
export const BOOK_NOTE_MAX = 60;

/** 「我的预约排号」里的一个号：今天在哪家店取的（D-229） */
export interface VisitTicket {
  id: number;
  no: number;
  status: 'waiting' | 'called' | 'served' | 'skipped' | 'cancelled';
  status_name: string;
  ahead: number;
  day: string;
  store: { id: number; name: string };
}
export interface MyVisits {
  /** 今天取的号，新取的在前 */
  tickets: VisitTicket[];
  /** 今天起的预约（含店里取消的），近的在前 */
  upcoming: MyBooking[];
  /** 以前的预约、自己取消的，近的在前 */
  past: MyBooking[];
}
export const getMyVisits = () => api<MyVisits>(`${SB}/bookings`);
export const ticketOpen = (t: VisitTicket) => t.status === 'waiting' || t.status === 'called';
