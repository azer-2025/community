import { api } from './client';
import type { Content } from './marketing';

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
  /** 商品金额 */
  total_fen: number;
  /** 券减了多少（D-219，商户出），实付 = 商品金额 − 券 */
  discount_fen: number;
  pay_fen: number;
  /** 线上收款状态（D-235，docs/rules/shop.md「线上支付」）：线下付的门店一直是 none */
  pay_status: 'none' | 'unpaid' | 'paid' | 'refunded';
  pay_status_name: string;
  pay_no: string;
  refunded_fen: number;
  paid_at: string | null;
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
  /** 门店名（多门店的店长用） */
  store: string;
  /** 自提「3 栋 · 尾号 1234」，送货上门带单元门牌；不给名字和完整手机号 */
  who: string;
}

export const getSettlements = () => api<{ items: Settlement[] }>('/api/merchant/shop/money/settlements');

export const getSettlement = (id: number) => api<SettlementDetail>(`/api/merchant/shop/money/settlements/${id}`);

export const refreshSettlement = (storeId: number) =>
  api<{ items: Settlement[] }>(`/api/merchant/shop/money/settlements/refresh?store_id=${storeId}`, { method: 'POST' });

export const confirmSettlement = (id: number, note: string) =>
  api<Settlement>(`/api/merchant/shop/money/settlements/${id}/confirm`, { method: 'POST', json: { note } });

/* ---------- 钱袋子（D-235，docs/rules/shop.md「线上支付」「对账」「结算」） ---------- */

export type PayMode = 'offline' | 'online';
export type ReconStatus = 'ok' | 'diff';
export type SettlementStatus = 'calc' | 'confirmed' | 'paying' | 'paid' | 'void';

/** 一家门店的收银设置 */
export interface StoreMoney {
  id: number;
  name: string;
  pay_mode: PayMode;
  pay_mode_name: string;
  /** 万分之几，3% 就是 300 */
  commission_bp: number;
  /** 是不是单独设的佣金（false 表示用平台默认值） */
  commission_bp_set: boolean;
  settle_cycle: 'day' | 'week' | 'month';
  settle_cycle_name: string;
}

export interface Settlement {
  id: number;
  no: string;
  store_id: number;
  store: string;
  period: string;
  start_day: string;
  end_day: string;
  orders: number;
  gross_fen: number;
  refund_fen: number;
  commission_fen: number;
  net_fen: number;
  status: SettlementStatus;
  status_name: string;
  note: string;
  pay_ref: string;
  created_at: string;
  confirmed_at: string | null;
  paid_at: string | null;
}

export interface SettlementDetail extends Settlement {
  items: {
    id: number;
    no: string;
    day: string;
    pay_fen: number;
    paid_fen: number;
    refunded_fen: number;
    done_at: string | null;
  }[];
}

export interface Wallet {
  from: string;
  to: string;
  /** 这段时间线上收到的钱 */
  paid_fen: number;
  orders: number;
  refund_fen: number;
  /** 完成了、还没进结算单的钱 */
  unsettled_fen: number;
  /** 已经打给商户的钱 */
  paid_out_fen: number;
  /** 有差异没处理的天数 */
  diff_days: number;
  stores: StoreMoney[];
  pending_settlements: Settlement[];
  commission_default_bp: number;
  commission_max_bp: number;
  /** 有没有门店开着线上支付 */
  online: boolean;
}

export interface ReconRow {
  id: number;
  day: string;
  orders: number;
  orders_fen: number;
  channel_fen: number;
  refund_fen: number;
  /** 平台账 − 渠道，正负都有 */
  gap_fen: number;
  status: ReconStatus;
  status_name: string;
  note: string;
  checked_at: string | null;
  check_note: string;
}

export const getWallet = () => api<Wallet>('/api/merchant/shop/money');

export const putStoreMoney = (
  storeId: number,
  body: { pay_mode?: PayMode; commission_bp?: number; clear_commission?: boolean; settle_cycle?: string },
) =>
  api<{ store: StoreMoney; changed: string[] }>(`/api/merchant/shop/money/stores/${storeId}`, {
    method: 'PUT',
    json: body,
  });

export const getRecon = (storeId: number) =>
  api<{ store: string; items: ReconRow[] }>(`/api/merchant/shop/money/recon?store_id=${storeId}`);

export const checkRecon = (id: number, note: string) =>
  api<ReconRow>(`/api/merchant/shop/money/recon/${id}/check`, { method: 'POST', json: { note } });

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

/* ---------- 经营分析（D-216，docs/rules/shop.md「经营报告」等） ---------- */

export type ReportKind = 'day' | 'week' | 'month';

export interface Money {
  revenue_fen: number;
  orders: number;
}

export interface Summary extends Money {
  avg_fen: number;
  /** 周边好店的订单 */
  shop: Money;
  /** 导入、手工录的收银数据 */
  pos: Money;
}

export interface Compare {
  /** 「比前一天」「比上周同一天」「比上一周」「比上个月」 */
  label: string;
  /** 变化百分比；之前是 0 没法比时为 null */
  revenue_pct: number | null;
  orders_pct: number | null;
  avg_pct: number | null;
  before: Summary;
}

export interface Report extends Summary {
  kind: ReportKind;
  kind_name: string;
  start: string;
  end: string;
  /** 「11月10日」「11月3日–9日」「2026年10月」 */
  label: string;
  compare: Compare[];
  top: { name: string; qty: number; amount_fen: number }[];
  /** 按天：日报是到这天为止 14 天，周报月报是这段时间里每天 */
  trend: { day: string; revenue_fen: number; orders: number }[];
  /** 多门店时每家门店的数（只有一家时为空） */
  stores: (Summary & { id: number; name: string })[];
  notes: string[];
  advice: string[];
  /** 推送、复制用的一段话 */
  text: string;
}

export function getReport(kind: ReportKind, day?: string, storeId?: number | null) {
  const q = new URLSearchParams({ kind });
  if (day) q.set('day', day);
  if (storeId) q.set('store_id', String(storeId));
  return api<Report>(`/api/merchant/shop/report?${q}`);
}

export interface Ranking {
  start: string;
  end: string;
  avg_qty: number;
  hot: { name: string; qty: number; amount_fen: number; prev_qty: number; change_pct: number | null }[];
  slow: { name: string; qty: number; prev_qty: number }[];
}

export interface RestockItem {
  product_id: number;
  name: string;
  stock: number;
  on_date: string;
  sold_since: number;
  left: number;
  daily: number;
  cover_days: number | null;
  need: boolean;
  suggest: number;
}

export interface Restock {
  store_id: number;
  store: string;
  has_stock: boolean;
  items: RestockItem[];
}

export interface Segment {
  start: string;
  end: string;
  staff: number;
  peak: number;
}

export interface Staffing {
  store_id: number;
  store: string;
  hours: string;
  capacity: number;
  weeks: number;
  days_with_data: number;
  weekday: Segment[];
  weekend: Segment[];
  busiest_weekday?: { hour: string; orders: number };
  busiest_weekend?: { hour: string; orders: number };
  text: string;
}

const storeQ = (storeId?: number | null) => (storeId ? `?store_id=${storeId}` : '');
export const getRanking = (storeId?: number | null) =>
  api<Ranking>(`/api/merchant/shop/analysis/products${storeQ(storeId)}`);
export const getRestock = (storeId?: number | null) =>
  api<Restock[]>(`/api/merchant/shop/analysis/restock${storeQ(storeId)}`);
export const getStaffing = (storeId?: number | null) =>
  api<Staffing[]>(`/api/merchant/shop/analysis/staffing${storeQ(storeId)}`);

/** 每天 8 点推来的报告（B3-55） */
export interface Pushed {
  id: number;
  kind: ReportKind;
  kind_name: string;
  start: string;
  end: string;
  label: string;
  text: string;
  created_at: string;
  read: boolean;
}

export const getPushed = () => api<{ unread: number; items: Pushed[] }>('/api/merchant/shop/reports');
export const readPushed = (id: number) => api<Pushed>(`/api/merchant/shop/reports/${id}/read`, { method: 'POST' });

/** 手工录一天的销售（B5-51） */
export interface ManualItem {
  name: string;
  quantity: number;
  amount_fen: number;
  stock: number | null;
}

export interface Manual {
  day: string;
  revenue_fen: number;
  orders: number;
  items: ManualItem[];
}

export const getManual = (storeId: number, day: string) =>
  api<Manual | null>(`/api/merchant/shop/manual?store_id=${storeId}&day=${day}`);
export const putManual = (body: Manual & { store_id: number }) =>
  api<{ id: number; day: string; items: number }>('/api/merchant/shop/manual', { method: 'PUT', json: body });

/** 几星及以下算差评（docs/rules/shop.md「评价」） */
export const LOW_STARS = 3;

/** 评价从哪来（D-224）：周边好店线上下单 / 附近店铺页到店买单；两处的编号各自从 1 起 */
export type ReviewSource = 'shop' | 'nearby';

/** 居民的一条评价（D-217）：不给名字和手机号，只给楼栋 */
export interface ReviewItem {
  id: number;
  source: ReviewSource;
  /** 「线上下单」「到店买单」 */
  source_name: string;
  /** 到店买单的评价可以配图；线上下单的没有 */
  photos: { url: string; thumb: string }[];
  store_id: number;
  store: string;
  stars: number;
  /** 3 星及以下 */
  low: boolean;
  text: string;
  items: string[];
  order_no: string;
  order_day: string;
  who: string;
  created_at: string;
  reply: string;
  reply_at: string | null;
  /** AI 店长拟的回复，还没确认 */
  draft: string;
  draft_at: string | null;
}

export interface ReviewSummary {
  count: number;
  avg: number | null;
  low: number;
  low_unreplied: number;
  days: number | null;
}

export const getReviews = (q: { stars_max?: number; unreplied?: boolean; store_id?: number } = {}) => {
  const p = new URLSearchParams();
  if (q.stars_max) p.set('stars_max', String(q.stars_max));
  if (q.unreplied) p.set('unreplied', 'true');
  if (q.store_id) p.set('store_id', String(q.store_id));
  return api<{ summary: ReviewSummary; items: ReviewItem[] }>(`/api/merchant/shop/reviews?${p}`);
};
export const replyReview = (r: Pick<ReviewItem, 'source' | 'id'>, text: string) =>
  api<ReviewItem>(`/api/merchant/shop/reviews/${r.source}/${r.id}/reply`, { method: 'POST', json: { text } });

/** 店长发给店员的店内通知（D-217）：AI 店长写草稿，店长点发送才发 */
export interface StaffNotice {
  id: number;
  store_id: number | null;
  store: string;
  text: string;
  status: 'draft' | 'sent';
  /** 会收到的店员 */
  to: string[];
  created_at: string;
  sent_at: string | null;
}

export const getNotices = () => api<StaffNotice[]>('/api/merchant/shop/notices');
export const editNotice = (id: number, text: string) =>
  api<StaffNotice>(`/api/merchant/shop/notices/${id}`, { method: 'PUT', json: { text } });
export const sendNotice = (id: number) => api<StaffNotice>(`/api/merchant/shop/notices/${id}/send`, { method: 'POST' });
export const dropNotice = (id: number) => api<void>(`/api/merchant/shop/notices/${id}`, { method: 'DELETE' });

/** AI 店长这句话写过的草稿：商户点确认才发出去 */
export type Draft =
  | { kind: 'review_reply'; id: number; review: ReviewItem }
  | { kind: 'nearby_review_reply'; id: number; review: ReviewItem }
  | { kind: 'marketing'; id: number; content: Content }
  | { kind: 'notice'; id: number; notice: StaffNotice };

export interface ChatOut {
  /** 这段对话的编号，下一句带上接着说 */
  chat_id: number;
  text: string;
  trace_id: string;
  tools: string[];
  /** 查了什么（中文名） */
  steps: string[];
  drafts: Draft[];
}

/** 和 AI 店长对话（B4-49、D-217）：对话存在中台，带 chat_id 接着说；不带是新对话 */
export const chat = (
  text: string,
  chatId: number | null,
  extra: { image_note?: string; store_id?: number | null } = {},
) => api<ChatOut>('/api/merchant/shop/chat', { method: 'POST', json: { text, chat_id: chatId, ...extra } });

const fileForm = (file: Blob, name: string) => {
  const body = new FormData();
  body.append('file', file, name);
  return body;
};

/** 发图片（D-225）：看图模型先说图里有什么，随下一句话带上（image_note） */
export const chatImage = (file: File) =>
  api<{ note: string }>('/api/merchant/shop/chat/image', { method: 'POST', body: fileForm(file, file.name) });

/** 说话（D-225）：一段录音转成文字 */
export const voiceToText = (audio: Blob, name: string) =>
  api<{ text: string }>('/api/merchant/shop/voice', { method: 'POST', body: fileForm(audio, name) });

/** 「设置 → 帮助与反馈」（docs/rules/shop.md「商户反馈」）：运营方在反馈工单里处理 */
export const APP_FEEDBACK_TAGS = ['用不明白', '出错了', '想要新功能', '投诉建议'];
export const sendFeedback = (tag: string, text: string) =>
  api('/api/merchant/shop/feedback', { method: 'POST', json: { tag, text } });

/** 点「回答不对」时选的原因（docs/rules/shop.md「AI 店长」） */
export const FEEDBACK_REASONS = ['数不对', '没听懂我的话', '太啰嗦', '该做的没做', '其他'];
export const chatFeedback = (
  chatId: number,
  body: { good: boolean; reason?: string; text?: string; trace_id: string; reply: string },
) => api(`/api/merchant/shop/chat/${chatId}/feedback`, { method: 'POST', json: body });

/** 商品管理（D-218）：店长按门店管，不删除，不卖了就下架 */
export interface ProductPhoto extends PhotoRef {
  photo: string | null;
  thumb: string | null;
}
export interface Product {
  id: number;
  store_id: number;
  name: string;
  category: string;
  price_fen: number | null;
  active: boolean;
  description: string;
  /** 商品照片（D-225）：店长拍过的才有，临时链接 */
  photo_id: number | null;
  thumb_id: number | null;
  photo: string | null;
  thumb: string | null;
  /** 封面之外的轮播图 */
  gallery: ProductPhoto[];
}

/** 拍商品存好的照片：加商品、改商品时带上 */
export interface PhotoRef {
  photo_id: number;
  thumb_id: number;
}
export const productPhoto = (file: File) =>
  api<PhotoRef & { photo: string; thumb: string }>('/api/merchant/shop/products/photo', {
    method: 'POST',
    body: fileForm(file, file.name),
  });
/** 看图认商品：认不出的字段是空的；same_name_id 是同名的老商品 */
export const recognizeProduct = (ref: PhotoRef) =>
  api<{ name: string; category: string; price_fen: number | null; same_name_id: number | null }>(
    '/api/merchant/shop/products/recognize',
    { method: 'POST', json: ref },
  );

export const getProducts = (storeId: number) => api<Product[]>(`/api/merchant/shop/products?store_id=${storeId}`);
export const addProduct = (body: {
  store_id: number;
  name: string;
  category: string;
  price_fen: number | null;
  description?: string;
  photo?: PhotoRef;
  gallery?: PhotoRef[];
}) => api<Product>('/api/merchant/shop/products', { method: 'POST', json: body });
export const editProduct = (
  id: number,
  body: {
    name?: string;
    category?: string;
    price_fen?: number;
    active?: boolean;
    description?: string;
    photo?: PhotoRef;
    gallery?: PhotoRef[];
  },
) => api<Product>(`/api/merchant/shop/products/${id}`, { method: 'PUT', json: body });

/** 优惠券（D-219，docs/rules/shop.md「优惠券」）：店长发满减券、停发，店员只能看 */
export type CouponState = 'active' | 'pending' | 'full' | 'ended' | 'stopped';
export interface Coupon {
  id: number;
  /** 「满 30 减 5」「无门槛减 3」 */
  rule: string;
  threshold_fen: number;
  cut_fen: number;
  store_id: number | null;
  /** 门店名，全部门店能用的是「全部门店」 */
  store: string;
  start_on: string;
  end_on: string;
  total: number;
  status: 'active' | 'stopped';
  state: CouponState;
  state_name: string;
  created_at: string;
  stopped_at: string | null;
  claimed: number;
  /** 用了券、没取消的单 */
  used: number;
  /** 这些单的实付 */
  gmv_fen: number;
  /** 券一共减了多少（商户出的钱） */
  cost_fen: number;
}
export interface CouponLimits {
  cut_max_fen: number;
  total_max: number;
  days_max: number;
  active_max: number;
}
export interface CouponIn {
  store_id: number | null;
  threshold_fen: number;
  cut_fen: number;
  total: number;
  start_on: string;
  end_on: string;
}

export const getCoupons = () => api<{ items: Coupon[]; limits: CouponLimits }>('/api/merchant/shop/coupons');
export const addCoupon = (body: CouponIn) => api<Coupon>('/api/merchant/shop/coupons', { method: 'POST', json: body });
export const stopCoupon = (id: number) => api<Coupon>(`/api/merchant/shop/coupons/${id}/stop`, { method: 'POST' });

/** 预约排号（D-222，docs/rules/shop.md「预约排号」）：店长开排号、开预约，店长店员叫号、标到店 */
export interface BookingSetting {
  queue_on: boolean;
  booking_on: boolean;
  slot_minutes: number;
  slot_capacity: number;
}
export type QueueStatus = 'waiting' | 'called' | 'served' | 'skipped' | 'cancelled';
export interface QueueTicket {
  id: number;
  no: number;
  status: QueueStatus;
  status_name: string;
  /** 「3 栋 · 尾号 1234」 */
  who: string;
  created_at: string;
  called_at: string | null;
}
export type BookingStatus = 'booked' | 'arrived' | 'no_show' | 'cancelled';
export interface Booking {
  id: number;
  day: string;
  slot: string;
  note: string;
  status: BookingStatus;
  status_name: string;
  cancelled_by: '' | 'resident' | 'merchant';
  cancel_reason: string;
  who: string;
  created_at: string;
}
export interface BookingPage {
  stores: { id: number; name: string }[];
  store_id: number;
  setting: BookingSetting;
  limits: { slot_minutes: number[]; capacity_max: number; book_days: number };
  /** 今天的排号，按号码 */
  queue: QueueTicket[];
  days: string[];
  day: string;
  slots: { slot: string; left: number; past: boolean }[];
  bookings: Booking[];
}
const BK = '/api/merchant/shop';
export const getBooking = (store_id?: number, day?: string) => {
  const q = new URLSearchParams();
  if (store_id) q.set('store_id', String(store_id));
  if (day) q.set('day', day);
  return api<BookingPage>(`${BK}/booking?${q}`);
};
export const saveBookingSetting = (store_id: number, body: BookingSetting) =>
  api<BookingPage>(`${BK}/booking/${store_id}/setting`, { method: 'PUT', json: body });
export const callNext = (store_id: number) => api<BookingPage>(`${BK}/booking/${store_id}/call`, { method: 'POST' });
export const queueAct = (id: number, action: 'serve' | 'skip') =>
  api<BookingPage>(`${BK}/queue/${id}/${action}`, { method: 'POST' });
export const bookingAct = (id: number, action: 'arrive' | 'no_show' | 'cancel', reason = '') =>
  api<BookingPage>(`${BK}/bookings/${id}/${action}`, { method: 'POST', json: { reason } });
