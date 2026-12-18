import { api } from '../../api/client';

/** 法律咨询接口（backend/app/routers/legal.py）。只有本人看得到。 */

export const BASE = '/s/legal';
const slow = () => ({ signal: AbortSignal.timeout(90_000) });

export interface Meta {
  scenes: { key: string; name: string }[];
  templates: { key: string; name: string; fields: { key: string; label: string }[] }[];
  disclaimer: string;
  lawyer: { weekdays: string[]; slots: string[]; place: string };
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

export interface Day {
  day: string;
  weekday: string;
  today: boolean;
  slots: { slot: string; free: boolean }[];
}

export interface Booking {
  id: number;
  scene: string;
  scene_name: string;
  day: string;
  weekday: string;
  slot: string;
  place: string;
  phone: string;
  summary: string;
  case_id: number | null;
  status: 'booked' | 'cancelled' | 'done';
  active?: boolean;
  status_name: string;
  created_at: string;
}

/** The local API may temporarily be one version behind the resident frontend. */
export function slotStarted(day: string, slot: string, now = Date.now()) {
  const start = Date.parse(`${day}T${slot.split('-')[0]}:00+08:00`);
  return !Number.isFinite(start) || start <= now;
}

export function isBookingActive(booking: Booking) {
  return booking.status === 'booked' && booking.active !== false && !slotStarted(booking.day, booking.slot);
}

export function bookingStatus(booking: Booking) {
  return booking.status === 'booked'
    ? isBookingActive(booking)
      ? '待确认'
      : '时段已过 · 未确认'
    : booking.status_name;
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
export const getSlots = () => api<Day[]>('/api/legal/slots');
export const getBookings = () => api<Booking[]>('/api/legal/bookings');
export const book = (body: {
  scene: string;
  day: string;
  slot: string;
  phone: string;
  summary: string;
  case_id: number | null;
}) => api<Booking>('/api/legal/bookings', { method: 'POST', json: body });
export const cancelBooking = (id: number) => api<Booking>(`/api/legal/bookings/${id}/cancel`, { method: 'POST' });

export function dayText(iso: string) {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
