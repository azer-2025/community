import { api } from '../api/client';
import type { UploadedPhoto } from '../api/uploads';

/** 居民主界面接口，旧报修和快递演示仍使用开发接口。 */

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
  urgency_name?: string;
  status: string;
  status_name?: string;
  worker: string;
  worker_phone?: string;
  worker_rating?: number | null;
  worker_done_count?: number;
  address?: string;
  description?: string;
  overdue?: boolean;
  created_at: string;
  assigned_at: string | null;
  due_at: string;
  finished_at: string | null;
  rating: number | null;
  events: { at: string; actor: string; action: string; note: string; photos: UploadedPhoto[] }[];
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
  /** 居民传好的照片 file_id（POST /api/resident/uploads，D-129） */
  photos: number[];
}

/** 本户快递：待取的和近 7 天取走的 */
export interface DemoParcel {
  proxy_name?: string;
  proxy_tail?: string;
  note?: string;
  status_name: string;
  aged: boolean;
  id: number;
  carrier: string;
  tracking_tail: string;
  pickup_code: string;
  status: 'waiting' | 'picked' | string;
  in_at: string;
  out_at: string | null;
}

export type LifeAct = 'cancel' | 'urge' | 'check' | 'rate' | 'complain';

/** 订单还在走流程（没完成、没取消）：首页抽屉、我的页按这个数「进行中」 */
export const LIFE_ACTIVE = new Set(['unpaid', 'created', 'dispatched', 'accepted', 'serving', 'finished', 'checked']);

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

/** 居民意见反馈（D-115，docs/rules/feedback.md）：存在中台，运营端拉去处理 */
export interface NewFeedback {
  /** chat 对话里点「回答不对」/ settings 设置页「反馈问题」 */
  entry: 'chat' | 'settings';
  tag: string;
  content: string;
  question?: string;
  answer?: string;
}

export const demoApi = {
  home: () => api<DemoHome>('/api/resident/home', { cache: 'no-store' }),
  tickets: () => api<DemoTickets>('/api/resident/tickets/board'),
  parcels: () => api<{ items: DemoParcel[] }>('/api/parcels/mine'),
  lifeOrders: () => api<{ items: LifeOrder[] }>('/api/life/orders'),
  feedbackMeta: () => api<{ tags: Record<string, string>; content_max: number }>('/api/feedback/meta'),
  feedback: (body: NewFeedback) => api<{ id: number }>('/api/feedback', { method: 'POST', json: body }),
  newTicket: (body: NewTicket) =>
    api<DemoTicket>('/api/resident/tickets', {
      method: 'POST',
      json: { ...body, photo_ids: body.photos, idempotency_key: crypto.randomUUID?.() ?? String(Date.now()) },
    }),
  acceptTicket: (no: string, body: { rating?: number; comment?: string } = {}) =>
    api<DemoTicket>(`/api/resident/tickets/${encodeURIComponent(no)}/accept`, {
      method: 'POST',
      json: body,
    }),
};
