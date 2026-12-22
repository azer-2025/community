// 居民投诉建议与物业处理
import { api } from './client';

export type ComplaintStatus = 'submitted' | 'processing' | 'replied' | 'closed';
export type ComplaintKind = 'complaint' | 'suggestion';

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
  assignee_id?: number;
  reply_by: string;
  house: string;
  resident: string;
  resident_phone: string;
  created_at: string;
  updated_at: string;
  replied_at: string | null;
  events?: ComplaintEvent[];
}

export interface ComplaintList {
  statuses: Record<ComplaintStatus, string>;
  transitions: Record<ComplaintStatus, ComplaintStatus[]>;
  kinds: Record<ComplaintKind, string>;
  categories: Record<string, string>;
  items: Complaint[];
}

export const getComplaints = (status = '') =>
  api<ComplaintList>(`/api/complaints/staff${status ? `?status=${status}` : ''}`);

export const getComplaint = (id: number) => api<Complaint>(`/api/complaints/staff/${id}`);

export const updateComplaint = (id: number, status: ComplaintStatus, note: string, assignee_id?: number) =>
  api<Complaint>(`/api/complaints/staff/${id}/reply`, {
    method: 'POST',
    json: { status, note, assignee_id },
  });
