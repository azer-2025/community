import { ApiError, api } from '../../api/client';

/** 报告解读接口（backend/app/routers/report.py）。resident_id 不传是自己；看老人的带上（授权家属）。 */

export const BASE = '/s/report';

export interface Person {
  id: number;
  name: string;
  me: boolean;
  kind: 'me' | 'authorized';
}

export interface ReportBrief {
  id: number;
  resident_id: number;
  kind: string;
  kind_name: string;
  title: string;
  hospital: string;
  report_date: string | null;
  items: number;
  abnormal: number;
  abnormal_names: string[];
  rechecks: number;
  urgent: boolean;
  created_at: string;
}

export interface ReportList {
  person: { id: number; name: string; me: boolean };
  reports: ReportBrief[];
  pages_max: number;
  disclaimer: string;
}

export type Flag = 'normal' | 'high' | 'low' | 'abnormal';

export interface Item {
  name: string;
  value: string;
  unit: string;
  range: string;
  flag: Flag;
  flag_name: string;
  plain: string;
  recheck: boolean;
}

export interface Recheck {
  item: string;
  why: string;
  department: string;
}

export interface Report extends Omit<ReportBrief, 'items' | 'rechecks'> {
  pages: number;
  summary: string;
  items: Item[];
  rechecks: Recheck[];
  note: string;
  can_delete: boolean;
  label: string;
  disclaimer: string;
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

const q = (resident?: number) => (resident ? `?resident_id=${resident}` : '');

export const getPeople = () => api<Person[]>('/api/report/people');
export const getReports = (resident?: number) => api<ReportList>(`/api/report/reports${q(resident)}`);
export const getReport = (id: number) => api<Report>(`/api/report/reports/${id}`);
export const deleteReport = (id: number) => api<void>(`/api/report/reports/${id}`, { method: 'DELETE' });

/** 识别并解读（几十秒），照片认完就删 */
export const createReport = (fileIds: number[], resident?: number, note = '') =>
  slow<Report>(
    '/api/report/reports',
    { method: 'POST', json: { resident_id: resident, file_ids: fileIds, note } },
    150,
  );

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一页报告照片：申请直传表单 → 浏览器直传对象存储，返回文件编号，解读时带上。 */
export async function uploadPage(blob: Blob, resident?: number): Promise<number> {
  const form = await api<UploadForm>('/api/report/uploads', {
    method: 'POST',
    json: { resident_id: resident, filename: 'report.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'report.jpg');
  const sent = await fetch(form.url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重拍');
  return form.id;
}

/** 2026-11-20 → 2026年11月20日 */
export function dayText(day: string | null) {
  if (!day) return '';
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return `${y}年${m}月${d}日`;
}
