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

/** 生活助手服务列表的一行（B 的居民端接口 /api/life/services，B2-50） */
export interface LifeService {
  id: number;
  category: string;
  item: string;
  pricing: string;
  unit: string;
  price_fen: number;
  tier: string;
  minimum: string;
  includes: string;
  excludes: string;
  duration_minutes: number;
  note: string;
  provider: { id: number; code: string; name: string };
}

export type LifeSort = 'default' | 'price_asc' | 'price_desc';

export const LOGIN_URL = '/api/dev/demo-login';

export const demoApi = {
  home: () => api<DemoHome>('/api/dev/demo/home'),
  tickets: () => api<DemoTickets>('/api/dev/demo/tickets'),
  parcels: () => api<{ items: DemoParcel[] }>('/api/dev/demo/parcels'),
  policies: () => api<{ items: DemoPolicy[] }>('/api/dev/demo/policies'),
  /** 生活助手是 B 已经做好的居民端接口，直接调 */
  lifeMeta: () => api<{ catalog: Record<string, { item: string; pricing: string; unit: string }[]> }>('/api/life/meta'),
  lifeServices: (category: string, sort: LifeSort) =>
    api<{ total: number; items: LifeService[] }>(
      `/api/life/services?${new URLSearchParams({ category, sort }).toString()}`,
    ),
  newTicket: (body: NewTicket) => api<DemoTicket>('/api/dev/demo/tickets', { method: 'POST', json: body }),
};
