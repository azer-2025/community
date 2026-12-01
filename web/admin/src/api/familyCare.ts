import { api } from './client';

const API = '/api/family-care/duty';
export type CareState = 'pending' | 'assigned' | 'processing' | 'done';
export type CareOutcome = 'safe' | 'no_answer' | 'referred';

export interface DutyVisit {
  id: number;
  no: string;
  state: CareState;
  label: string;
  outcome: string | null;
  created_at: string;
  accepted_at: string | null;
  arrived_at: string | null;
  replied_at: string | null;
  waiting: boolean;
}

export interface DutyDetail extends DutyVisit {
  house: string;
  elder: string;
  callback: string;
  explanations: string[];
  handoff: string;
}

export const getDutyVisits = () => api<DutyVisit[]>(API);
export const getDutyDetail = (id: number) => api<DutyDetail>(`${API}/visits/${id}`);
export const setDutyState = (
  id: number,
  state: Exclude<CareState, 'pending'>,
  outcome?: CareOutcome,
  handoff?: string,
  reported_at?: string,
) => api<DutyVisit>(`${API}/visits/${id}`, { method: 'PATCH', json: { state, outcome, handoff, reported_at } });
