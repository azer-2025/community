import { api } from '../../api/client';

/** 证件照（A，D-132）：接口见 backend/app/routers/idphoto.py，规则见 docs/rules/idphoto.md。 */
export const BASE = '/s/idphoto';
const A = '/api/idphoto';

export interface Spec {
  key: string;
  name: string;
  width: number;
  height: number;
  mm: string;
  backgrounds: string[];
}

export interface Meta {
  specs: Spec[];
  backgrounds: Record<string, { name: string; color: string }>;
  outfits: Record<string, string>;
  daily_max: number;
  left_today: number;
  ready: boolean;
}

export type Kind = 'id' | 'pro';

export interface Work {
  id: number;
  kind: Kind;
  title: string;
  spec: string;
  size_text: string;
  background: string;
  outfit: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  status_text: string;
  error: string;
  source: string | null;
  result: string | null;
  result_bytes?: number | null;
  sheet: string | null;
  sheet_count: number;
  ai_label: string;
  created_at: string;
}

export const getMeta = () => api<Meta>(`${A}/meta`);
export const getWorks = () => api<{ items: Work[] }>(`${A}/works`);
export const getWork = (id: string | number) => api<Work>(`${A}/works/${id}`);
export const createWork = (body: {
  file_id: number;
  kind: Kind;
  spec?: string;
  background?: string;
  outfit?: string;
}) => api<Work>(`${A}/works`, { method: 'POST', json: body });
export const deleteWork = (id: number) => api<void>(`${A}/works/${id}`, { method: 'DELETE' });

export const busy = (w: Work) => w.status === 'queued' || w.status === 'running';
