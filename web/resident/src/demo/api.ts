import { api } from '../api/client';

/** 演示页用的开发接口（backend/app/routers/dev_demo.py，只在 DEV_MODE=1 时有）。正式接口做好后改调正式接口。 */

export interface DemoHome {
  name: string;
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

export const LOGIN_URL = '/api/dev/demo-login';

export const demoApi = {
  home: () => api<DemoHome>('/api/dev/demo/home'),
  tickets: () => api<DemoTickets>('/api/dev/demo/tickets'),
  newTicket: (body: NewTicket) => api<DemoTicket>('/api/dev/demo/tickets', { method: 'POST', json: body }),
};
