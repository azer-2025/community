import { api } from '../../api/client';

export type MealContext = { id: string; revision: number; title: string; shopping: string[]; bought: string[] };
type Line = { name: string; amount_fen: number; item: string | null };
export type MealDraft = {
  id: number;
  result: {
    readable: boolean;
    merchant: string;
    spent_on: string | null;
    amount_fen: number | null;
    lines: Array<Omit<Line, 'amount_fen'> & { amount_fen: number | null }>;
  };
};
export type Allocation = {
  request_id: string;
  revision: number;
  receipt_id: number | null;
  spent_on: string;
  amount_fen: number;
  merchant: string;
  lines: Line[];
};
const endpoint = (id: string) => `/api/family-action/${encodeURIComponent(id)}/receipt-`;
const privateRequest = { mode: 'same-origin', redirect: 'error', cache: 'no-store' } as const;
export async function getMealContext(id: string) {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname) || !/^[a-f0-9]{32}$/.test(id))
    throw new Error('本餐安排不可用，请返回家庭规划。');
  const context = await api<Omit<MealContext, 'id'>>(`${endpoint(id)}context`, privateRequest);
  return { ...context, id };
}
export const readMealPhoto = (meal: MealContext, file_id: number, signal: AbortSignal) =>
  api<MealDraft>(`${endpoint(meal.id)}scan`, {
    ...privateRequest,
    method: 'POST',
    signal,
    json: { revision: meal.revision, file_id },
  });
export const confirmAllocation = (meal: MealContext, json: Allocation) =>
  api<{ entry_id: number; meal_cost_fen: number }>(`${endpoint(meal.id)}confirm`, {
    ...privateRequest,
    method: 'POST',
    json,
  });
