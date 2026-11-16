import { api } from '../../api/client';

const BASE = '/api/weekly';

export interface ReportBrief {
  id: number;
  week_start: string;
  week_end: string;
  total_minutes: number;
  weak: string[];
  created_at: string;
}

export interface WeekData {
  week_start: string;
  week_end: string;
  minutes: number[];
  total_minutes: number;
  days_used: number;
  study: {
    questions: number;
    solved: number;
    subjects: Record<string, number>;
    weak: string[];
    explained: string[];
    blocked: number;
  };
  speaking: { practices: number; sentences: number; avg: number | null; scenes: string[]; fix: string[] };
  essay: { count: number; avg: number | null; items: { title: string; score: number; band: string }[]; typos: number };
  picturebook: { books: number; read: number; titles: string[]; quiz: string };
  weak: string[];
}

export interface Org {
  id: number;
  kind: string;
  name: string;
  tags: string[];
  ages: [number, number];
  address: string;
  hours: string;
  price: string;
  phone: string;
  intro: string;
}

export interface Report extends ReportBrief {
  data: WeekData;
  comment: string;
  advice: string[];
  orgs: Org[];
  ai_label: string;
  child?: { id: number; nickname: string; grade: string };
}

export interface ChildRow {
  id: number;
  nickname: string;
  grade: string;
  latest: ReportBrief | null;
  count: number;
}

export const home = () => api<{ children: ChildRow[] }>(`${BASE}/home`);
export const childPage = (id: number) =>
  api<{
    child: { id: number; nickname: string; grade: string };
    weeks: { week_start: string; week_end: string; done: boolean }[];
    reports: ReportBrief[];
  }>(`${BASE}/children/${id}`);
/** 生成一周的周报：汇总加模型写点评，要几秒到十几秒。 */
export const makeReport = (id: number, weekStart: string) =>
  api<Report>(`${BASE}/children/${id}/reports`, {
    method: 'POST',
    json: { week_start: weekStart },
    signal: AbortSignal.timeout(90_000),
  });
export const getReport = (id: number, rid: number) => api<Report>(`${BASE}/children/${id}/reports/${rid}`);
