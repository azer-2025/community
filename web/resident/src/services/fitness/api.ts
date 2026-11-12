import { ApiError, api } from '../../api/client';

/** 健身教练接口（backend/app/routers/fitness.py）。只看自己的。 */

export const BASE = '/s/fitness';

export interface Options {
  goals: Record<string, string>;
  levels: Record<string, string>;
  minutes: number[];
  days_per_week: number[];
  equipment: Record<string, string>;
  feels: Record<string, string>;
  form_exercises: string[];
  form_photos_max: number;
  venue_kinds: Record<string, string>;
  disclaimer: string;
}

export interface Profile {
  goal: string;
  level: string;
  minutes: number;
  days_per_week: number;
  equipment: string[];
  limits: string;
  updated_at?: string;
}

export interface Item {
  name: string;
  amount: string;
  tip: string;
}

export interface Day {
  day: number;
  title: string;
  minutes: number;
  items: Item[];
}

export interface Week {
  week: number;
  focus: string;
  days: Day[];
}

export interface Plan {
  id: number;
  summary: string;
  weeks: Week[];
  start_date: string;
  end_date: string;
  created_at: string;
  label: string;
}

export interface Checkin {
  week: number;
  day: number;
  on_date: string;
  feel: string;
  feel_name: string;
  minutes: number;
}

export interface Stats {
  total: number;
  done: number;
  due: number;
  rate: number;
  minutes: number;
  week: number;
  trained_today: boolean;
  /** 最近 3 次里有 2 次太累：提示可以重排计划降低强度 */
  too_hard: boolean;
}

export interface Home {
  profile: Profile | null;
  plan: Plan | null;
  checkins?: Checkin[];
  next?: (Day & { week: number }) | null;
  stats?: Stats;
  disclaimer: string;
}

export interface Advice {
  visible: boolean;
  exercise: string;
  good: string[];
  fixes: { problem: string; how: string }[];
  safety: string;
}

export interface FormRecord {
  id: number;
  exercise: string;
  photos: number;
  advice: Advice;
  created_at: string;
  label: string;
  disclaimer: string;
}

export interface Venue {
  id: number;
  name: string;
  kind: string;
  kind_name: string;
  address: string;
  hours: string;
  price: string;
  phone: string;
  distance_m: number;
  tags: string[];
  intro: string;
}

/** 要等几十秒的请求（模型生成）：放宽超时；超时了给一句中文提示，不把浏览器的英文错误给居民看。 */
async function slow<T>(path: string, init: Parameters<typeof api>[1], seconds: number): Promise<T> {
  try {
    return await api<T>(path, { ...init, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, '等得太久了，请稍后再试', 'network');
  }
}

export const getOptions = () => api<Options>('/api/fitness/options');
export const getHome = () => api<Home>('/api/fitness/home');
export const saveProfile = (body: Omit<Profile, 'updated_at'>) =>
  api<Profile>('/api/fitness/profile', { method: 'PUT', json: body });
export const makePlan = () => slow<Plan>('/api/fitness/plan', { method: 'POST' }, 150);
export const checkin = (body: { week: number; day: number; feel: string; minutes: number }) =>
  api<Checkin>('/api/fitness/checkins', { method: 'POST', json: body });
export const getForms = () => api<FormRecord[]>('/api/fitness/forms');
export const getForm = (id: number) => api<FormRecord>(`/api/fitness/forms/${id}`);
export const checkForm = (exercise: string, fileIds: number[]) =>
  slow<FormRecord>('/api/fitness/forms', { method: 'POST', json: { exercise, file_ids: fileIds } }, 90);
export const getVenues = (kind?: string) =>
  api<Venue[]>(`/api/fitness/venues${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`);

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张动作照片：申请直传表单 → 浏览器直传对象存储，返回文件编号，看动作时带上。 */
export async function uploadPhoto(blob: Blob): Promise<number> {
  const form = await api<UploadForm>('/api/fitness/uploads', {
    method: 'POST',
    json: { filename: 'pose.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'pose.jpg');
  const sent = await fetch(form.url, { method: 'POST', body }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重拍');
  return form.id;
}

/** 2026-11-20 → 11月20日 */
export function dayText(day: string) {
  const [, m, d] = day.split('-').map(Number);
  return `${m}月${d}日`;
}

export function distanceText(m: number) {
  return m < 1000 ? `${m} 米` : `${(m / 1000).toFixed(1)} 公里`;
}
