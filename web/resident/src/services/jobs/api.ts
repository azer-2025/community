/**
 * 求职的接口（backend/app/routers/career.py 的 /api/career/...，D-136）：简历（填写、拍照识别）、AI 简历优化、
 * 写字楼企业的岗位、投递、模拟面试（逐题点评、语音回答转文字、总评）。
 */
import { api } from '../../api/client';

export const BASE = '/s/jobs';

export interface Enterprise {
  id: number;
  name: string;
  address: string;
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
  salary: string;
  headcount: number;
  education: string;
  experience: string;
  tags: string[];
  open: boolean;
  enterprise: Enterprise;
  applied: Applied | null;
  created_at: string;
}

export interface JobDetail extends Job {
  description: string;
  requirements: string;
}

export interface Application extends Applied {
  note: string;
  job: { id: number; title: string; salary: string; enterprise: string };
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
  application_status: Record<string, string>;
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

export const getJobs = (category: string, q: string) =>
  api<{ items: Job[] }>(`/api/career/jobs?category=${encodeURIComponent(category)}&q=${encodeURIComponent(q)}`);
export const getJob = (id: number) => api<JobDetail>(`/api/career/jobs/${id}`);
export const applyJob = (id: number, note: string) =>
  api<Application>(`/api/career/jobs/${id}/apply`, { method: 'POST', json: { note } });
export const getApplications = () => api<{ items: Application[] }>('/api/career/applications');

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
