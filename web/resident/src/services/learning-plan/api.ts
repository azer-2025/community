import { api } from '../../api/client';

export interface Child {
  id: number;
  nickname: string;
  grade: string;
}

export interface LearningPlan {
  id: number;
  child_id: number;
  child_name: string;
  grade: string;
  title: string;
  goal: string;
  deadline: string;
  daily_minutes: number;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface GenerateInput {
  child_id: number;
  goal: string;
  deadline: string;
  daily_minutes: number;
}

export interface UpdateInput {
  title: string;
  content: string;
  deadline: string;
  daily_minutes: number;
}

export const BASE = '/s/learning-plan';
const API = '/api/learning-plans';

export const getChildren = () => api<Child[]>(`${API}/children`);
export const getPlans = () => api<{ items: LearningPlan[] }>(API);
export const getPlan = (id: string) => api<LearningPlan>(`${API}/${id}`);
export const generatePlan = (body: GenerateInput) =>
  api<LearningPlan>(`${API}/generate`, {
    method: 'POST',
    json: body,
    signal: AbortSignal.timeout(100_000),
  });
export const updatePlan = (id: string, body: UpdateInput) =>
  api<LearningPlan>(`${API}/${id}`, { method: 'PUT', json: body });
export const deletePlan = (id: string) => api<void>(`${API}/${id}`, { method: 'DELETE' });

export const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export function dateText(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  return `${year}年${month}月${date}日`;
}
