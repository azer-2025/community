import { api } from '../../api/client';

/** 社区治理接口（backend/app/routers/gov.py，D-147）。 */

export const BASE = '/s/gov';
const SLOW = () => AbortSignal.timeout(90_000);

export type Status = 'submitted' | 'accepted' | 'processing' | 'done';

export interface Meta {
  categories: Record<string, string>;
  statuses: Record<Status, string>;
  buildings: string[];
  my_building: string;
  places: string[];
  limits: { text_min: number; text: number; place: number; photos: number; question: number };
  accept_within_hours: number;
  volunteer_kinds: Record<string, string>;
  levels: { name: string; hours: number }[];
  quick_questions: string[];
  disclaimer: string;
  cancel_before_hours: number;
  ai: boolean;
}

export interface GovPhoto {
  id: number;
  url: string;
  thumb: string;
}

export interface Report {
  id: number;
  text: string;
  category: string;
  category_name: string;
  category_by: 'ai' | 'resident';
  near: string;
  place: string;
  where: string;
  who: string;
  public: boolean;
  status: Status;
  status_name: string;
  metoo_count: number;
  metoo: boolean;
  mine: boolean;
  photos: GovPhoto[];
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export interface ReportEvent {
  id: number;
  status: Status;
  status_name: string;
  note: string;
  by: string;
  photos: GovPhoto[];
  at: string;
}

export interface ReportDetail extends Report {
  events: ReportEvent[];
}

export interface ReportIn {
  text: string;
  category: string;
  category_by: 'ai' | 'resident';
  near: string;
  place: string;
  public: boolean;
  photo_file_ids: number[];
}

export interface Notice {
  id: number;
  kind: 'notice' | 'activity';
  title: string;
  summary: string;
  place: string;
  start_at: string | null;
  end_at: string | null;
  capacity: number;
  signup_count: number;
  pinned: boolean;
  new: boolean;
  created_at: string;
  body?: string;
}

export interface PolicyCard {
  code: string;
  name: string;
  summary: string;
  topic: string;
  region: string;
  amount: number | null;
  payout: string;
  link: string;
}

export interface Answer {
  id: number;
  question: string;
  answer: string;
  ai: boolean;
  ai_error: string;
  notice: string;
  disclaimer: string;
  policies: PolicyCard[];
  created_at: string;
}

export type VolunteerState = 'open' | 'full' | 'ongoing' | 'ended' | 'cancelled';

export interface Activity {
  id: number;
  title: string;
  kind: string;
  kind_name: string;
  place: string;
  start_at: string;
  end_at: string;
  need: number;
  signed: number;
  left: number;
  hours: number;
  organizer: string;
  state: VolunteerState;
  mine: boolean;
  absent: boolean;
  can_cancel: boolean;
  intro?: string;
  contact?: string;
}

export interface Badge {
  key: string;
  name: string;
  kind: string;
  times: number;
  have: number;
  got: boolean;
}

export interface MyVolunteer {
  hours: number;
  times: number;
  level: { name: string; index: number; from: number; next: { name: string; hours: number; left: number } | null };
  badges: Badge[];
  records: {
    id: number;
    title: string;
    kind: string;
    kind_name: string;
    place: string;
    start_at: string;
    hours: number;
  }[];
  upcoming: Activity[];
}

export interface Home {
  notices: Notice[];
  volunteers: Activity[];
  reports_open: number;
  reports_total: number;
  volunteer_hours: number;
}

export const getMeta = () => api<Meta>('/api/gov/meta');
export const getHome = () => api<Home>('/api/gov/home');

export const classify = (text: string) =>
  api<{ category: string; category_name: string }>('/api/gov/reports/classify', {
    method: 'POST',
    json: { text },
    signal: SLOW(),
  });
export const submitReport = (body: ReportIn) => api<ReportDetail>('/api/gov/reports', { method: 'POST', json: body });
export const myReports = () => api<Report[]>('/api/gov/reports/mine');
export const publicReports = (category = '') =>
  api<Report[]>(`/api/gov/reports/public${category ? `?category=${encodeURIComponent(category)}` : ''}`);
export const getReport = (id: number | string) => api<ReportDetail>(`/api/gov/reports/${id}`);
export const setMetoo = (id: number, on: boolean) =>
  api<{ metoo: boolean; metoo_count: number }>(`/api/gov/reports/${id}/metoo`, { method: on ? 'POST' : 'DELETE' });

export const getNotices = (kind: 'notice' | 'activity') => api<Notice[]>(`/api/gov/notices?kind=${kind}`);
export const getNotice = (id: number | string) => api<Notice>(`/api/gov/notices/${id}`);

export const askPolicy = (question: string) =>
  api<Answer>('/api/gov/policy/ask', { method: 'POST', json: { question }, signal: SLOW() });
export const getQuestions = () => api<Answer[]>('/api/gov/policy/questions');

export const getActivities = (scope: 'open' | 'past' = 'open') =>
  api<Activity[]>(`/api/gov/volunteer/activities?scope=${scope}`);
export const getActivity = (id: number | string) => api<Activity>(`/api/gov/volunteer/activities/${id}`);
export const signupActivity = (id: number, on: boolean) =>
  api<Activity>(`/api/gov/volunteer/activities/${id}/signup`, { method: on ? 'POST' : 'DELETE' });
export const myVolunteer = () => api<MyVolunteer>('/api/gov/volunteer/me');
