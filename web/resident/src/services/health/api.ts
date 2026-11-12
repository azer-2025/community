import { api } from '../../api/client';

/** AI 问诊接口（backend/app/routers/health.py）。 */

export const BASE = '/s/health';

export interface Meta {
  center: string;
  page_disclaimer: string;
  disclaimer: string;
  levels: Record<string, string>;
  depts: string[];
  summary_fields: Record<string, string>;
  statuses: Record<ApptStatus, string>;
  halves: Record<'am' | 'pm', string>;
  book_days: number;
  cancel_hours: number;
  retention_days: number;
  phone: string;
}

export interface Consent {
  agreed: boolean;
  version: number;
  items: string[];
}

export type Level = 'home' | 'clinic' | 'hospital' | 'emergency';

export interface Triage {
  level: Level;
  level_name: string;
  dept: string;
  reason: string;
  tips: string[];
}

export interface Sos {
  kind: string;
  title: string;
  advice: string;
  phone: string;
}

export interface UserMsg {
  role: 'user';
  text: string;
  at?: string | null;
}

export interface AiMsg {
  role: 'ai';
  text: string;
  at?: string | null;
  triage: Triage | null;
  emergency: Sos | null;
  unsure: boolean;
  disclaimer: string;
}

export type Msg = UserMsg | AiMsg;

export interface Handoff {
  doctor: string;
  doctor_id: number | null;
  text: string;
}

export interface AskResult {
  chat_id: number | null;
  saved: boolean;
  messages: [UserMsg, AiMsg];
  handoff: Handoff | null;
  /** 说到危急症状时这次通知了几位家人（A3-48）；30 分钟内通知过的是 0 */
  family_told: number;
}

export type Summary = Record<string, string>;

export interface Chat {
  id: number;
  title: string;
  created_at: string;
  expires_on: string;
  triage: Triage | null;
  emergency: string;
  has_summary: boolean;
  shared: boolean;
  messages?: Msg[];
  summary?: Summary | null;
}

export interface Doctor {
  id: number;
  name: string;
  dept: string;
  title: string;
  good_at: string;
  family: boolean;
  shifts?: { weekday: number; half: 'am' | 'pm' }[];
}

export interface Slot {
  at: string;
  half: 'am' | 'pm';
  left: number;
  open: boolean;
}

export interface Person {
  id: number;
  name: string;
  me: boolean;
  kind: 'me' | 'household' | 'authorized';
}

export type ApptStatus = 'pending' | 'confirmed' | 'moved' | 'done' | 'cancelled';

export interface Appt {
  id: number;
  no: string;
  status: ApptStatus;
  status_name: string;
  starts_at: string;
  day: string;
  at: string;
  doctor: Doctor;
  patient: { id: number; name: string };
  booked_by: { id: number; name: string } | null;
  note: string;
  summary: Summary | null;
  created_at: string;
  moved_from: string | null;
  move_reason: string;
  cancelled_by: string;
  cancel_reason: string;
}

export interface Referral {
  id: number;
  doctor: string;
  question: string;
  summary: Summary | null;
  status: 'open' | 'replied';
  status_name: string;
  reply: string;
  created_at: string;
  replied_at: string | null;
}

export const getMeta = () => api<Meta>('/api/health/meta');
export const getConsent = () => api<Consent>('/api/health/consent');
export const agree = () => api<{ agreed: boolean }>('/api/health/consent', { method: 'POST' });
export const revoke = () => api<{ agreed: boolean; deleted: number }>('/api/health/consent', { method: 'DELETE' });

export const ask = (text: string, chatId: number | null, history: { role: string; text: string }[]) =>
  api<AskResult>('/api/health/ask', { method: 'POST', json: { text, chat_id: chatId, history } });

export const getChats = () => api<Chat[]>('/api/health/chats');
export const getChat = (id: number) => api<Chat>(`/api/health/chats/${id}`);
export const deleteChat = (id: number) => api(`/api/health/chats/${id}`, { method: 'DELETE' });
export const share = (id: number, shared: boolean) =>
  api<Chat>(`/api/health/chats/${id}/share`, { method: 'PUT', json: { shared } });
export const makeSummary = (chatId: number | null, history: { role: string; text: string }[]) =>
  api<{ summary: Summary; fields: Record<string, string> }>('/api/health/summary', {
    method: 'POST',
    json: { chat_id: chatId, history },
  });

export const getFamilyDoctor = () => api<{ doctor: Doctor | null }>('/api/health/family-doctor');
export const refer = (question: string, chatId: number | null, summary: Summary | null) =>
  api<Referral>('/api/health/referrals', { method: 'POST', json: { question, chat_id: chatId, summary } });
export const getReferrals = () => api<Referral[]>('/api/health/referrals');

export const getPeople = () => api<Person[]>('/api/health/people');
export const getDoctors = () => api<{ days: string[]; doctors: Doctor[] }>('/api/health/doctors');
export const getSlots = (doctorId: number, day: string) =>
  api<Slot[]>(`/api/health/slots?${new URLSearchParams({ doctor_id: String(doctorId), day })}`);
export const book = (body: {
  resident_id?: number;
  doctor_id: number;
  day: string;
  at: string;
  note: string;
  summary: Summary | null;
}) => api<Appt>('/api/health/appointments', { method: 'POST', json: body });
export const getAppts = () => api<Appt[]>('/api/health/appointments');
export const cancelAppt = (id: number) => api<Appt>(`/api/health/appointments/${id}/cancel`, { method: 'POST' });
export const answerAppt = (id: number, accept: boolean) =>
  api<Appt>(`/api/health/appointments/${id}/answer`, { method: 'POST', json: { accept } });

export const SUMMARY_FIELDS: Record<string, string> = {
  chief: '主诉',
  duration: '持续时间',
  accompany: '伴随症状',
  history: '既往病史',
  medication: '在用的药',
  advice: '建议',
};

const WEEK = '日一二三四五六';

/** 2026-11-12 → 11月12日 周四；今天、明天直接说 */
export function dayText(day: string, short = false): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((date.getTime() - today.getTime()) / 86400000);
  const rel = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : '';
  if (short) return rel || `周${WEEK[date.getDay()]}`;
  return `${m}月${d}日 ${rel || `周${WEEK[date.getDay()]}`}`;
}

export function slotEnd(at: string): string {
  const [h, m] = at.split(':').map(Number);
  const t = h * 60 + m + 30;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export const LEVEL_TONE: Record<Level, string> = {
  home: 'ok',
  clinic: 'info',
  hospital: 'warn',
  emergency: 'bad',
};

/** 首次打开问诊时问过同意没有（不同意也能用，只问一次；以后在「问诊记录与设置」里改） */
const ASKED = 'hys.health.consentAsked';
export const consentAsked = {
  get: () => localStorage.getItem(ASKED) === '1',
  set: () => localStorage.setItem(ASKED, '1'),
};
