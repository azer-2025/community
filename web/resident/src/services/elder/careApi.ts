import { api } from '../../api/client';
import type { PilotMeta } from '../../components';

const API = '/api/family-care';
export const CARE_PATH = '/demo/elder/care';
export const FAMILY_CARE_PATH = '/demo/elder/family';

export interface CareCheckin {
  state: 'reported' | 'pending' | 'empty' | 'stale';
  label: string;
  confirmed_at: string | null;
  confirmed_day: string | null;
  updated_at: string;
  source: string;
}

export type CareScope = 'view_checkin' | 'request_visit';

export interface CarePerson {
  id: number;
  name: string;
  view_checkin: boolean;
  request_visit: boolean;
}

export interface CareVisit {
  id: number;
  no: string;
  state: 'pending' | 'assigned' | 'processing' | 'done';
  label: string;
  outcome: string | null;
  created_at: string;
  accepted_at: string | null;
  arrived_at: string | null;
  replied_at: string | null;
  waiting: boolean;
}

export interface CareHomeData extends PilotMeta {
  me: { name: string; checkin: CareCheckin; contacts: CarePerson[] } | null;
  guarded: CarePerson[];
  checkin: CareCheckin | null;
  visits: CareVisit[];
}

export interface CareAccess {
  id: number;
  at: string;
  kind: string;
  actor: string;
  reference: string;
}

export interface CareAccessPage {
  items: CareAccess[];
  next: number | null;
}

export const getCareHome = (signal: AbortSignal) => api<CareHomeData>(`${API}/home`, { signal });
export const getGuarded = (id: number, signal: AbortSignal) => api<CareHomeData>(`${API}/home?focus=${id}`, { signal });
export const reportCareCheckin = () => api<CareCheckin>(`${API}/checkin`, { method: 'POST' });
export const setCareScope = (id: number, scope: CareScope, on: boolean) =>
  api<CarePerson>(`${API}/grants/${id}`, { method: 'PATCH', json: { [scope]: on } });
export const askVisit = (id: number, request_key: string, explanation: string) =>
  api<{ visit: CareVisit; merged: boolean }>(`${API}/elders/${id}/visits`, {
    method: 'POST',
    json: { request_key, explanation },
  });
export const getCareVisit = (id: string, signal: AbortSignal) => api<CareVisit>(`${API}/visits/${id}`, { signal });
export const getCareAccess = (before: number | null, signal: AbortSignal) =>
  api<CareAccessPage>(`${API}/access${before ? `?before=${before}` : ''}`, { signal });
