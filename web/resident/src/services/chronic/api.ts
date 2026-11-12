import { ApiError, api } from '../../api/client';

/** 慢病管理接口（backend/app/routers/chronic.py）。resident_id 不传是自己；看家人的带上（同户成员、授权家属）。 */

export const BASE = '/s/chronic';

export type Kind = 'bp' | 'glucose' | 'hr' | 'weight';
export type Level = 'normal' | 'notice' | 'warn' | 'urgent';
export const KINDS: Kind[] = ['bp', 'glucose', 'hr', 'weight'];
export const KIND_NAMES: Record<Kind, string> = { bp: '血压', glucose: '血糖', hr: '心率', weight: '体重' };
export const KIND_UNITS: Record<Kind, string> = { bp: 'mmHg', glucose: 'mmol/L', hr: '次/分', weight: 'kg' };

export interface Person {
  id: number;
  name: string;
  me: boolean;
  kind: 'me' | 'household' | 'authorized';
}

export interface Reading {
  id: number;
  kind: Kind;
  kind_name: string;
  unit: string;
  value: number;
  value2: number | null;
  pulse: number | null;
  context: string;
  context_name: string;
  text: string;
  measured_at: string;
  source: 'manual' | 'photo' | 'device';
  source_name: string;
  level: Level;
  level_text: string;
  level_name: string;
  advice: string;
  note: string;
  notified: number;
  recorded_by: number | null;
}

export interface FollowupBrief {
  id: number;
  doctor: string;
  team: string;
  way: string;
  way_name: string;
  visited_on: string;
  next_on: string | null;
  brief: string;
}

export interface Followup extends FollowupBrief {
  findings: string;
  advice: string;
}

export interface Overview {
  person: { id: number; name: string; me: boolean };
  today: string;
  latest: Partial<Record<Kind, Reading>>;
  measured_today: number;
  alerts: Reading[];
  next_followup: FollowupBrief | null;
  devices: number;
  disclaimer: string;
}

export interface Rules {
  kinds: Record<Kind, { name: string; unit: string }>;
  ranges: Record<string, [number, number]>;
  contexts: Record<string, string>;
  levels: Record<Level, string>;
  device_kinds: Record<string, string>;
  trend_days: number[];
  disclaimer: string;
}

export interface Point {
  at: string;
  value: number;
  value2: number | null;
  level: Level;
}

interface Stat {
  avg: number;
  max: number;
  min: number;
}

export interface TrendData {
  kind: Kind;
  days: number;
  start: string;
  end: string;
  points: Point[];
  stats: { count: number; abnormal: number; value: Stat | null; value2: Stat | null };
}

export interface Device {
  id: number;
  kind: string;
  kind_name: string;
  sn: string;
  name: string;
  bound_at: string;
  last_seen_at: string | null;
}

export interface Scanned {
  readable: boolean;
  device: '' | 'bp' | 'glucose';
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  glucose: number | null;
  label: string;
  hint: string;
}

/** 记一笔页从拍照页带过来的读数 */
export interface Prefill {
  kind: Kind;
  value?: number | null;
  value2?: number | null;
  pulse?: number | null;
  source: 'photo';
}

const q = (resident?: number, extra: Record<string, string | number | undefined> = {}) => {
  const params = new URLSearchParams();
  if (resident) params.set('resident_id', String(resident));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== '') params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : '';
};

export const getPeople = () => api<Person[]>('/api/chronic/people');
export const getRules = () => api<Rules>('/api/chronic/rules');
export const getOverview = (resident?: number) => api<Overview>(`/api/chronic/overview${q(resident)}`);
export const getReadings = (resident: number | undefined, kind: Kind, days: number) =>
  api<Reading[]>(`/api/chronic/readings${q(resident, { kind, days })}`);
export const getTrend = (resident: number | undefined, kind: Kind, days: number) =>
  api<TrendData>(`/api/chronic/trend${q(resident, { kind, days })}`);
export const addReading = (body: Record<string, unknown>) =>
  api<Reading>('/api/chronic/readings', { method: 'POST', json: body });
export const deleteReading = (id: number) => api<void>(`/api/chronic/readings/${id}`, { method: 'DELETE' });
export const getFollowups = (resident?: number) => api<FollowupBrief[]>(`/api/chronic/followups${q(resident)}`);
export const getFollowup = (id: number) => api<Followup>(`/api/chronic/followups/${id}`);
export const getDevices = (resident?: number) => api<Device[]>(`/api/chronic/devices${q(resident)}`);
export const bindDevice = (body: { resident_id?: number; kind: string; sn: string; name: string }) =>
  api<Device>('/api/chronic/devices', { method: 'POST', json: body });
export const unbindDevice = (id: number) => api<void>(`/api/chronic/devices/${id}`, { method: 'DELETE' });

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张屏幕照片：申请直传表单 → 浏览器直传对象存储，返回文件编号，识别时带上。 */
export async function uploadPhoto(blob: Blob, resident?: number): Promise<number> {
  const form = await api<UploadForm>('/api/chronic/uploads', {
    method: 'POST',
    json: { resident_id: resident, filename: 'screen.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'screen.jpg');
  const sent = await fetch(form.url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重拍');
  return form.id;
}

/** 要等十几秒的请求（看图模型）：放宽超时；超时了给一句中文提示，不把浏览器的英文错误给居民看。 */
async function slow<T>(path: string, init: Parameters<typeof api>[1], seconds: number): Promise<T> {
  try {
    return await api<T>(path, { ...init, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, '等得太久了，请稍后再试', 'network');
  }
}

/** 认屏幕上的读数（几秒到十几秒），照片认完就删 */
export const scan = (fileIds: number[]) =>
  slow<Scanned>('/api/chronic/scan', { method: 'POST', json: { file_ids: fileIds } }, 90);

/** 2026-11-12T08:05:00+08:00 → 11月12日 08:05 */
export function timeText(iso: string) {
  const [d, t] = iso.split('T');
  const [, m, day] = d.split('-').map(Number);
  return `${m}月${day}日 ${t.slice(0, 5)}`;
}

/** 2026-11-20 → 11月20日 */
export function dayText(day: string) {
  const [, m, d] = day.slice(0, 10).split('-').map(Number);
  return `${m}月${d}日`;
}

/** 级别 → Pill 颜色 */
export const TONE: Record<Level, 'green' | 'orange' | 'red'> = {
  normal: 'green',
  notice: 'orange',
  warn: 'red',
  urgent: 'red',
};

/** 首页、列表上显示的数：血压 136/86，其他照写 */
export function shortValue(r: Pick<Reading, 'kind' | 'value' | 'value2'>) {
  return r.kind === 'bp' ? `${r.value}/${r.value2}` : String(r.value);
}
