import { api } from '../../api/client';
import type { Person } from './api';

/** 社区 OPC（D-124，backend/app/routers/opc.py）。需求还是 /api/community/posts?kind=help（./api.ts 的 listPosts）。 */
const O = '/api/opc';

export interface StudioService {
  name: string;
  price: string;
}

export interface Studio {
  id: number;
  name: string;
  field: string;
  field_name: string;
  intro: string;
  services: StudioService[];
  tags: string[];
  owner: Person;
  /** 完成了几条需求（被选中、已解决的需求帖，现算） */
  done: number;
  /** 入驻第几天；还没入驻是 0 */
  days: number;
}

export interface MyStudio extends Studio {
  status: 'pending' | 'approved' | 'rejected';
  status_name: string;
  reject_reason: string;
  updated_at: string;
}

export interface OpcMeta {
  overview: { studios: number; open_needs: number; solved_this_month: number; spaces: number };
  fields: Record<string, string>;
  status: Record<string, string>;
  space_kinds: Record<string, string>;
  slots: Record<string, { name: string; start: string; end: string }>;
  event_kinds: Record<string, string>;
  limits: Record<
    | 'name'
    | 'intro'
    | 'services'
    | 'service_name'
    | 'service_price'
    | 'tags'
    | 'tag'
    | 'book_days'
    | 'book_active'
    | 'cancel_before_min',
    number
  >;
  mine: MyStudio | null;
}

export interface Space {
  id: number;
  name: string;
  kind: 'desk' | 'room';
  kind_name: string;
  seats: number;
  capacity: number;
  place: string;
  facilities: string[];
}

export interface SpaceDays extends Space {
  days: { day: string; slots: { slot: string; left: number; mine: number | null; past: boolean }[] }[];
}

export interface Booking {
  id: number;
  space: Space;
  day: string;
  slot: string;
  slot_name: string;
  time: string;
}

export interface OpcEvent {
  id: number;
  title: string;
  kind: string;
  kind_name: string;
  starts_at: string;
  ends_at: string;
  place: string;
  host: string;
  intro: string;
  capacity: number;
  signed: number;
  mine: boolean;
}

export interface OpcPolicy {
  code: string;
  name: string;
  topic: string;
  summary: string;
  amount: number | null;
  payout: string;
}

export const getOpcMeta = () => api<OpcMeta>(`${O}/meta`);
export const listStudios = (field = '') => api<Studio[]>(`${O}/studios${field ? `?field=${field}` : ''}`);
export const getStudio = (id: number) =>
  api<(Studio & { mine: false }) | (MyStudio & { mine: true })>(`${O}/studios/${id}`);
export const saveStudio = (body: {
  name: string;
  field: string;
  intro: string;
  services: StudioService[];
  tags: string[];
}) => api<MyStudio>(`${O}/studio`, { method: 'PUT', json: body });

export const getSpaces = () => api<{ spaces: SpaceDays[]; mine: Booking[] }>(`${O}/spaces`);
export const book = (space_id: number, day: string, slot: string) =>
  api<Booking>(`${O}/bookings`, { method: 'POST', json: { space_id, day, slot } });
export const cancelBooking = (id: number) => api<void>(`${O}/bookings/${id}`, { method: 'DELETE' });

export const listEvents = () => api<OpcEvent[]>(`${O}/events`);
export const signup = (id: number) => api<OpcEvent[]>(`${O}/events/${id}/signup`, { method: 'POST' });
export const cancelSignup = (id: number) => api<OpcEvent[]>(`${O}/events/${id}/signup`, { method: 'DELETE' });

export const listOpcPolicies = () => api<OpcPolicy[]>(`${O}/policies`);

/** 「2026-11-14」→「11月14日 周五」；今天、明天直接说 */
export function dayLabel(day: string, today = new Date()): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const diff = Math.round(
    (date.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000,
  );
  const week = `周${'日一二三四五六'[date.getDay()]}`;
  if (diff === 0) return `今天 ${week}`;
  if (diff === 1) return `明天 ${week}`;
  return `${m}月${d}日 ${week}`;
}
