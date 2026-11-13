import { api } from '../../api/client';

/** 心理陪伴接口（backend/app/routers/mind.py）。记录只有本人看得到。 */

export const BASE = '/s/mind';

export type Risk = 'none' | 'attention' | 'high';

export interface Hotline {
  name: string;
  phone: string;
}

export interface Meta {
  hotlines: Hotline[];
  options: string[];
  scales: { key: string; name: string; questions: string[] }[];
  risks: Record<Risk, string>;
}

export interface Turn {
  id: number;
  role: 'user' | 'ai';
  text: string;
  risk: Risk;
  label: string;
  created_at: string;
}

export interface TestResult {
  id: number;
  scale: string;
  scale_name: string;
  score: number;
  max: number;
  level: string;
  advice: string;
  high_risk: boolean;
  refer: boolean;
  answers: number[];
  created_at: string;
  hotlines?: Hotline[];
}

export interface Referral {
  id: number;
  source: 'chat' | 'test' | 'self';
  source_name: string;
  phone: string;
  prefer: string;
  note: string;
  status: 'pending' | 'contacted' | 'closed';
  status_name: string;
  created_at: string;
}

export interface Home {
  last_test: TestResult | null;
  talks: number;
  referral: Referral | null;
  hotlines: Hotline[];
}

export const getMeta = () => api<Meta>('/api/mind/meta');
export const getHome = () => api<Home>('/api/mind/home');
export const getTurns = () => api<Turn[]>('/api/mind/turns');
export const say = (text: string) =>
  api<{ turns: Turn[]; risk: Risk; hotlines: Hotline[]; refer: boolean }>('/api/mind/chat', {
    method: 'POST',
    json: { text },
    signal: AbortSignal.timeout(60_000),
  });
export const deleteRecords = () => api<void>('/api/mind/records', { method: 'DELETE' });
export const submitTest = (scale: string, answers: number[]) =>
  api<TestResult>('/api/mind/tests', { method: 'POST', json: { scale, answers } });
export const getTests = () => api<TestResult[]>('/api/mind/tests');
export const getTest = (id: number) => api<TestResult>(`/api/mind/tests/${id}`);
export const getReferrals = () => api<Referral[]>('/api/mind/referrals');
export const refer = (body: { source: string; phone: string; prefer: string; note: string }) =>
  api<Referral>('/api/mind/referrals', { method: 'POST', json: body });

export function dayText(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
