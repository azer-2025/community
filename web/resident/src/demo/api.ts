import { api } from '../api/client';

/** 演示页用的开发接口（backend/app/routers/dev_demo.py，只在 DEV_MODE=1 时有）。正式接口做好后改调正式接口。 */

export interface DemoHome {
  name: string;
  /** 中间打码的手机号，设置页显示 */
  phone: string;
  house: string;
  parcels: { carrier: string; pickup_code: string }[];
  notices: { id: number; kind: string; title: string }[];
  open_tickets: number;
  /** 家庭相册（A 的 AI 相册）：张数、同户成员、最近几张（缩略图是 1 小时有效的临时链接） */
  album: { photos: number; members: string[]; recent: { id: number; thumb: string; month: string }[] };
}

export interface DemoTicket {
  id: number;
  no: string;
  title: string;
  category: string;
  urgency: string;
  status: string;
  worker: string;
  created_at: string;
  assigned_at: string | null;
  due_at: string;
  finished_at: string | null;
  rating: number | null;
  events: { at: string; actor: string; action: string; note: string }[];
}

export interface DemoTickets {
  status_labels: Record<string, string>;
  items: DemoTicket[];
}

export interface NewTicket {
  category: string;
  urgency: string;
  title: string;
  description: string;
}

/** 本户快递：待取的和近 7 天取走的 */
export interface DemoParcel {
  id: number;
  carrier: string;
  tracking_tail: string;
  pickup_code: string;
  status: 'waiting' | 'picked' | string;
  in_at: string;
  out_at: string | null;
}

/** 居民政策（B 的惠民政策库，backend/app/serial/policy.py 的 policy_detail） */
export interface DemoPolicy {
  id: number;
  code: string;
  name: string;
  topic: string;
  summary: string;
  region: string;
  amount: number | null;
  payout: string;
  status: string;
  url: string;
  eligibility: string;
  exclusive: string;
  benefit: string;
  time_limit: string;
  apply_from: string | null;
  apply_to: string | null;
  effective_to: string | null;
  issuer: string;
  doc_no: string;
  condition_rows: { group_no: string; field: string; op: string; value: string; note: string }[];
  material_rows: { name: string; copies: string; note: string; needed_when: string }[];
  channel_rows: { mode: string; name: string; address: string; phone: string }[];
}

/** 生活助手（D-115）：服务、单价、订单都在运营端，中台 /api/life/* 校验居民身份后转调 */
export interface LifeService {
  service: string;
  category: string;
  /** 平台统一价（元），按运营端此刻生效的价目 */
  price: number;
  unit: string;
  /** 标准服务时长（分钟） */
  minutes: number;
  /** false：还没有服务商入驻覆盖本小区，下不了单 */
  available: boolean;
  providers: { name: string; rating: number }[];
  /** 这位居民下单能享受的优惠（会员折扣和券取省得多的，D-212）；没有优惠为 null */
  offer: { off: number; note: string; label: string; pay: number } | null;
}

export interface LifeCatalog {
  community: string;
  categories: string[];
  items: LifeService[];
}

export type LifeAct = 'cancel' | 'urge' | 'check' | 'rate' | 'complain';

export interface LifeOrder {
  no: string;
  service: string;
  category: string;
  /** 标价 */
  amount: number;
  /** 会员折扣或券减掉的钱，平台承担 */
  discount: number;
  discount_note: string;
  /** 实付 = 标价 - 优惠 */
  pay: number;
  /** created 待派单 / dispatched 待接单 / accepted 待上门 / serving 服务中 / finished 待验收 / checked 待评价 / closed 已完成 / cancelled 已取消 */
  status: string;
  status_text: string;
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
  /** 现在能做的操作，运营端按订单状态给 */
  actions: LifeAct[];
  complaint: { status: string; status_text: string } | null;
}

export type LifeSort = 'default' | 'price_asc' | 'price_desc';

/** 生活助手 · 我的会员权益和券（D-212）：运营端按居民账户算 */
export interface LifeBenefits {
  /** 运营端的居民账户号 */
  account: string;
  level: string;
  level_name: string;
  /** 今天有效的会员期：金卡 / 银卡 / 金卡体验卡 / 银发关怀 */
  cards: { level: string; name: string; discount: number; categories: string[]; end_on: string }[];
  /** issued 推给我、还没领 / claimed 领了、下单自动用 */
  coupons: {
    id: number;
    status: 'issued' | 'claimed';
    name: string;
    kind: string;
    kind_text: string;
    /** 券面大字：¥15 / 8.5折 / 金卡 */
    face: string;
    rule: string;
    /** issued：活动最后一天（日期）；claimed：用到什么时候（时间） */
    until: string;
  }[];
}

/** 居民意见反馈（D-115，docs/rules/feedback.md）：存在中台，运营端拉去处理 */
export interface NewFeedback {
  /** chat 对话里点「回答不对」/ settings 设置页「反馈问题」 */
  entry: 'chat' | 'settings';
  tag: string;
  content: string;
  question?: string;
  answer?: string;
}

export const LOGIN_URL = '/api/dev/demo-login';

export const demoApi = {
  home: () => api<DemoHome>('/api/dev/demo/home'),
  tickets: () => api<DemoTickets>('/api/dev/demo/tickets'),
  parcels: () => api<{ items: DemoParcel[] }>('/api/dev/demo/parcels'),
  policies: () => api<{ items: DemoPolicy[] }>('/api/dev/demo/policies'),
  lifeServices: () => api<LifeCatalog>('/api/life/services'),
  lifeBenefits: () => api<LifeBenefits>('/api/life/benefits'),
  lifeClaim: (id: number) => api<LifeBenefits>(`/api/life/coupons/${id}/claim`, { method: 'POST' }),
  lifeOrders: () => api<{ items: LifeOrder[] }>('/api/life/orders'),
  lifeOrder: (no: string) => api<LifeOrder>(`/api/life/orders/${no}`),
  /** 下单后是一张待付款的单和支付单（D-230）；正式页面 /s/life/ 接着付款，演示页只拿订单 */
  lifeBook: (service: string, appointmentAt: Date) =>
    api<{ order: LifeOrder }>('/api/life/orders', {
      method: 'POST',
      json: { service, appointment_at: appointmentAt.toISOString() },
    }),
  lifeAct: (no: string, act: LifeAct, body: { reason?: string; passed?: boolean; stars?: number } = {}) =>
    api<LifeOrder>(`/api/life/orders/${no}/${act}`, { method: 'POST', json: body }),
  feedbackMeta: () => api<{ tags: Record<string, string>; content_max: number }>('/api/feedback/meta'),
  feedback: (body: NewFeedback) => api<{ id: number }>('/api/feedback', { method: 'POST', json: body }),
  newTicket: (body: NewTicket) => api<DemoTicket>('/api/dev/demo/tickets', { method: 'POST', json: body }),
};
