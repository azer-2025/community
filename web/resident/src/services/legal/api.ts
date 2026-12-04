import { api } from '../../api/client';

/** 法律咨询接口（backend/app/routers/legal.py）。只有本人看得到。 */

export const BASE = '/s/legal';
const slow = () => ({ signal: AbortSignal.timeout(90_000) });

export interface Meta {
  scenes: { key: string; name: string }[];
  templates: { key: string; name: string; fields: { key: string; label: string }[] }[];
  disclaimer: string;
  field_max: number;
  question_max: number;
}

export interface Turn {
  id: number;
  role: 'user' | 'ai';
  text: string;
  laws: string[];
  steps: string[];
  urgent: boolean;
  urgent_phone: string | null;
  label: string;
  disclaimer: string;
  created_at: string;
}

export interface Case {
  id: number;
  scene: string;
  scene_name: string;
  title: string;
  count: number;
  created_at: string;
  updated_at: string;
  turns?: Turn[];
}

export interface Doc {
  id: number;
  template: string;
  name: string;
  label: string;
  disclaimer: string;
  created_at: string;
  fields?: Record<string, string>;
  text?: string;
}

export const getMeta = () => api<Meta>('/api/legal/meta');
export const getCases = () => api<Case[]>('/api/legal/cases');
export const getCase = (id: number) => api<Case>(`/api/legal/cases/${id}`);
export const deleteCase = (id: number) => api<void>(`/api/legal/cases/${id}`, { method: 'DELETE' });
export const ask = (question: string, scene: string, caseId: number | null) =>
  api<Case>('/api/legal/ask', { method: 'POST', json: { question, scene, case_id: caseId }, ...slow() });
export const getDocs = () => api<Doc[]>('/api/legal/docs');
export const getDoc = (id: number) => api<Doc>(`/api/legal/docs/${id}`);
export const deleteDoc = (id: number) => api<void>(`/api/legal/docs/${id}`, { method: 'DELETE' });
export const draftDoc = (template: string, fields: Record<string, string>) =>
  api<Doc>('/api/legal/docs', { method: 'POST', json: { template, fields }, ...slow() });

export function dayText(iso: string) {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
