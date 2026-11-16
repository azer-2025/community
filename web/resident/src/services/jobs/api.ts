/**
 * 社区招聘的接口（backend/app/routers/career.py 的 /api/career/...，D-136、D-148）：简历（填写、拍照识别）、AI 简历优化、
 * 社区发布的岗位（社区岗位、周边商户、居民家里、写字楼企业）、投递与社区跟进、求职意向登记、模拟面试。
 */
import { api } from '../../api/client';

export const BASE = '/s/jobs';

export type PublisherKind = 'community' | 'shop' | 'family' | 'enterprise';
export type WorkType = 'full' | 'part' | 'gig' | 'volunteer';

export interface Publisher {
  kind: PublisherKind;
  kind_name: string;
  name: string;
  industry: string;
}

export interface Applied {
  id: number;
  status: string;
  status_name: string;
  at: string;
}

export interface Job {
  id: number;
  title: string;
  category: string;
  work_type: WorkType;
  work_type_name: string;
  salary: string;
  headcount: number;
  education: string;
  experience: string;
  tags: string[];
  open: boolean;
  publisher: Publisher;
  place: string;
  distance: string;
  schedule: string;
  verified: boolean;
  is_new: boolean;
  applied: Applied | null;
  created_at: string;
}

export interface JobDetail extends Job {
  description: string;
  requirements: string;
  verifier: string;
  verified_at: string | null;
  contact: string;
  resume_required: boolean;
}

export interface Step {
  status: string;
  status_name: string;
  at: string;
  note: string;
}

export interface Application extends Applied {
  note: string;
  steps: Step[];
  updated_at: string;
  next: string[];
  job: {
    id: number;
    title: string;
    salary: string;
    publisher: string;
    publisher_kind: PublisherKind;
    work_type_name: string;
  };
}

export interface Intent {
  registered: boolean;
  id?: number;
  wish?: string;
  work_types?: WorkType[];
  times?: string[];
  reach?: string;
  note?: string;
  active?: boolean;
  pushed?: { at: string; note: string; job: Job }[];
  updated_at?: string;
}

export interface IntentIn {
  wish: string;
  work_types: WorkType[];
  times: string[];
  reach: string;
  note: string;
}

export interface Resume {
  content: string;
  updated_at: string | null;
  max: number;
}

export interface Review {
  id: number;
  target: string;
  score: number;
  summary: string;
  adopted: boolean;
  created_at: string;
  label: string;
  original?: string;
  suggestions?: { title: string; detail: string }[];
  rewritten?: string;
}

export interface Turn {
  question: string;
  answer: string;
  voice: boolean;
  score: number | null;
  comment: string;
  better: string;
}

export interface Interview {
  id: number;
  job_id: number | null;
  title: string;
  total: number;
  answered: number;
  score: number | null;
  finished: boolean;
  finished_at: string | null;
  created_at: string;
  score_max: number;
  label: string;
  turns?: Turn[];
  summary?: { comment?: string; strengths?: string[]; improve?: string[] };
}

export interface Meta {
  categories: string[];
  publisher_kinds: Record<PublisherKind, string>;
  work_types: Record<WorkType, string>;
  application_status: Record<string, string>;
  intent_times: string[];
  intent_ranges: string[];
  wish_max: number;
  note_max: number;
  contact: string;
  questions: number;
  score_max: number;
  resume_max: number;
  answer_max: number;
}

/** 要等大模型的请求：最多等 90 秒（默认 20 秒不够），超时给一句人话。 */
async function slow<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  try {
    return await api<T>(path, { method: 'POST', ...init, signal: AbortSignal.timeout(90_000) });
  } catch (e) {
    if (e instanceof DOMException) throw new Error('AI 想得有点久，请稍后再试');
    throw e;
  }
}

export const getMeta = () => api<Meta>('/api/career/meta');
export const getResume = () => api<Resume>('/api/career/resume');
export const saveResume = (content: string) => api<Resume>('/api/career/resume', { method: 'PUT', json: { content } });
export const reviewResume = (target: string) => slow<Review>('/api/career/resume/review', { json: { target } });
export const getReviews = () => api<{ items: Review[] }>('/api/career/reviews');
export const getReview = (id: number) => api<Review>(`/api/career/reviews/${id}`);
export const adoptReview = (id: number) => api<Resume>(`/api/career/reviews/${id}/adopt`, { method: 'POST' });

export interface JobList {
  items: Job[];
  /** 各来源有几个岗位（不受来源筛选影响） */
  kinds: Record<PublisherKind, number>;
}
export const getJobs = (f: { kind?: string; work_type?: string; q?: string } = {}) =>
  api<JobList>(`/api/career/jobs?${new URLSearchParams({ kind: '', work_type: '', q: '', ...f })}`);
export const getJob = (id: number) => api<JobDetail>(`/api/career/jobs/${id}`);
export const applyJob = (id: number, note: string) =>
  api<Application>(`/api/career/jobs/${id}/apply`, { method: 'POST', json: { note } });
export const getApplications = () => api<{ items: Application[] }>('/api/career/applications');

export const getIntent = () => api<Intent>('/api/career/intent');
export const saveIntent = (body: IntentIn) => api<Intent>('/api/career/intent', { method: 'PUT', json: body });
export const closeIntent = () => api<Intent>('/api/career/intent/close', { method: 'POST' });

export const startInterview = (body: { job_id?: number; title?: string }) =>
  slow<Interview>('/api/career/interviews', { json: body });
export const getInterviews = () => api<{ items: Interview[] }>('/api/career/interviews');
export const getInterview = (id: number) => api<Interview>(`/api/career/interviews/${id}`);
export const answerInterview = (id: number, answer: string, voice: boolean) =>
  slow<Interview>(`/api/career/interviews/${id}/answer`, { json: { answer, voice } });

/** 上传文件（拍的简历照片、语音回答），表单字段名 field。 */
function upload<T>(path: string, field: string, blob: Blob, filename: string): Promise<T> {
  const body = new FormData();
  body.append(field, blob, filename);
  return slow<T>(path, { body });
}
export const ocrResume = (photo: Blob) =>
  upload<{ text: string }>('/api/career/resume/ocr', 'photo', photo, 'photo.jpg');
export const voiceAnswer = (id: number, audio: Blob, filename: string) =>
  upload<{ text: string }>(`/api/career/interviews/${id}/voice`, 'audio', audio, filename);

/** 四类来源的 emoji 和颜色（D-145 浅色圆角方块） */
export const KIND_LOOK: Record<PublisherKind, { e: string; color: string; short: string }> = {
  community: { e: '🏘️', color: '#0f8a6c', short: '社区岗位' },
  shop: { e: '🏪', color: '#ff8a3d', short: '周边商户' },
  family: { e: '🏠', color: '#e5537a', short: '居民家里' },
  enterprise: { e: '🏢', color: '#3370ff', short: '写字楼' },
};

/** 用工类型的胶囊颜色：零工、兼职突出 */
export const WORK_TONE: Record<WorkType, string> = {
  full: 'full',
  part: 'part',
  gig: 'gig',
  volunteer: 'vol',
};

export function dateText(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 复制到剪贴板；不支持的浏览器（微信老版本）退回 execCommand。 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('复制没成功，请长按文字手动复制');
  }
}
