import { api } from '../../api/client';

/** 康复训练接口（backend/app/routers/rehab.py）。只记自己的。 */

export const BASE = '/s/rehab';

export type Pose = 'lying' | 'sitting' | 'standing' | 'kneeling' | 'hand';

export interface Exercise {
  key: string;
  name: string;
  pose: Pose;
  pose_name: string;
  sets: number;
  reps: number;
  /** 每次保持几秒，0 是不用保持 */
  hold: number;
  how: string[];
  caution: string;
}

export interface ProgramBrief {
  key: string;
  name: string;
  for: string;
  weeks: number;
  days_per_week: number;
  count: number;
  caution: string;
}

export interface Program extends ProgramBrief {
  exercises: Exercise[];
  disclaimer?: string;
}

export interface CalendarDay {
  date: string;
  before_start: boolean;
  done: boolean;
  complete: boolean;
  pain: number | null;
}

export interface Progress {
  day_no: number;
  total_days: number;
  expected_days: number;
  done_days: number;
  rate: number;
  streak: number;
  sessions: number;
  minutes: number;
  pain_avg: number | null;
  pain_last: number | null;
  pain_stop: boolean;
  done_today: boolean;
  calendar: CalendarDay[];
}

export interface SessionRow {
  id: number;
  day: string;
  complete: boolean;
  seconds: number;
  pain: number;
  note: string;
  exercises: { key: string; name: string; sets: number; done: boolean }[];
  created_at: string;
}

export interface PlanInfo {
  plan: { id: number; start_date: string; note: string; program: Program } | null;
  progress?: Progress;
  recent?: SessionRow[];
  pain_levels?: { max: number; name: string }[];
  pain_stop?: number;
  disclaimer: string;
}

export interface Logged {
  session: SessionRow;
  pain_text: string;
  stop: boolean;
  progress: Progress;
}

export interface ShareLink {
  id: number;
  link: string;
  expires_at: string;
}

export const getPrograms = () => api<{ programs: ProgramBrief[]; disclaimer: string }>('/api/rehab/programs');
export const getProgram = (key: string) => api<Program>(`/api/rehab/programs/${key}`);
export const getPlan = () => api<PlanInfo>('/api/rehab/plan');
export const startPlan = (program: string, note: string) =>
  api('/api/rehab/plan', { method: 'POST', json: { program, note } });
export const stopPlan = () => api<void>('/api/rehab/plan/stop', { method: 'POST' });
export const logSession = (body: {
  exercises: { key: string; sets: number }[];
  seconds: number;
  pain: number;
  note: string;
}) => api<Logged>('/api/rehab/sessions', { method: 'POST', json: body });
export const createShare = () =>
  api<ShareLink & { summary: string; days: number }>('/api/rehab/share', { method: 'POST' });
export const getShares = () => api<ShareLink[]>('/api/rehab/shares');
export const revokeShare = (id: number) => api<void>(`/api/rehab/shares/${id}`, { method: 'DELETE' });

/** 3 组 × 10 次，每次保持 5 秒 */
export function amountText(e: Exercise) {
  return `${e.sets} 组 × ${e.reps} 次${e.hold ? `，每次保持 ${e.hold} 秒` : ''}`;
}

/** 2026-11-12T10:00:00+08:00 → 11月12日 10:00 */
export function timeText(iso: string) {
  const [d, t] = iso.split('T');
  const [, m, day] = d.split('-').map(Number);
  return `${m}月${day}日 ${t.slice(0, 5)}`;
}
