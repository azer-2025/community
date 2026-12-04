import { api } from '../../api/client';

export type ComplaintKind = 'complaint' | 'suggestion';
export type ComplaintStatus = 'submitted' | 'processing' | 'replied' | 'closed';

export interface ComplaintEvent {
  id: number;
  actor: string;
  status: ComplaintStatus;
  status_name: string;
  note: string;
  created_at: string;
}

export interface Complaint {
  id: number;
  no: string;
  kind: ComplaintKind;
  kind_name: string;
  category: string;
  category_name: string;
  title: string;
  content: string;
  status: ComplaintStatus;
  status_name: string;
  reply: string;
  created_at: string;
  updated_at: string;
  replied_at: string | null;
  events?: ComplaintEvent[];
}

export interface ComplaintPage {
  kinds: Record<ComplaintKind, string>;
  categories: Record<string, string>;
  statuses: Record<ComplaintStatus, string>;
  items: Complaint[];
}

export interface ComplaintInput {
  kind: ComplaintKind;
  category: string;
  title: string;
  content: string;
}

export const BASE = '/s/complaints';
const API = '/api/complaints';

export const getComplaints = () => api<ComplaintPage>(API);
export const getComplaint = (id: string) => api<Complaint>(`${API}/case/${id}`);
export const createComplaint = (body: ComplaintInput & { request_key: string }) =>
  api<Complaint>(API, { method: 'POST', json: body });

export function requestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `complaint-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function timeText(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  });
}
