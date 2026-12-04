import { api } from '../../api/client';

export interface FamilyPlan {
  id: number;
  plan_on: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface FamilyPlanInput {
  plan_on: string;
  title: string;
  content: string;
}

export const BASE = '/s/family-plan';
const API = '/api/family-plans';

export const listPlans = () => api<{ items: FamilyPlan[] }>(API);
export const getPlan = (id: string) => api<FamilyPlan>(`${API}/${id}`);
export const createPlan = (body: FamilyPlanInput & { request_key: string }) =>
  api<FamilyPlan>(API, { method: 'POST', json: body });
export const updatePlan = (id: string, body: FamilyPlanInput) =>
  api<FamilyPlan>(`${API}/${id}`, { method: 'PUT', json: body });
export const deletePlan = (id: string) => api<void>(`${API}/${id}`, { method: 'DELETE' });

export const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export function dateText(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  const weekday = '日一二三四五六'[new Date(year, month - 1, date).getDay()];
  return `${year}年${month}月${date}日 周${weekday}`;
}

export function requestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `plan-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
