import { api } from '../api/client';
import type { UploadedPhoto } from '../api/uploads';

const URL = '/api/resident/tickets';

export interface RepairSummary {
  no: string;
  title: string;
  category: string;
  urgency_name: string;
  status: string;
  status_name: string;
  worker: string;
  created_at: string;
  due_at: string;
  finished_at: string | null;
}

export interface RepairDetail extends RepairSummary {
  address: string;
  description: string;
  events: { at: string; actor: string; action: string; note: string; photos: UploadedPhoto[] }[];
}

export interface RepairList {
  items: RepairSummary[];
  total: number;
}

interface RepairMeta {
  address: string;
  categories: string[];
  urgencies: Record<string, string>;
  default_urgency: string;
  max_photos: number;
}

interface RepairInput {
  title: string;
  description: string;
  category: string;
  urgency: string;
  photo_ids: number[];
  idempotency_key: string;
}

export const REPAIR_PAGE_SIZE = 20;
export const listRepairs = (group: 'open' | 'done', page: number) =>
  api<RepairList>(`${URL}?group=${group}&page=${page}&size=${REPAIR_PAGE_SIZE}`, { cache: 'no-store' });
export const getRepair = (no: string) => api<RepairDetail>(`${URL}/${encodeURIComponent(no)}`, { cache: 'no-store' });
export const getRepairMeta = () => api<RepairMeta>(`${URL}/meta`);
export const submitRepair = (body: RepairInput) => api<RepairDetail>(URL, { method: 'POST', json: body });
