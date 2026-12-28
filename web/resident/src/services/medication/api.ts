import { ApiError, api } from '../../api/client';

/** 用药提醒接口（backend/app/routers/medication.py）。resident_id 不传是自己；看家人的带上（同户成员、授权家属）。 */

export interface Consent {
  agreed: boolean;
  version: number;
  items: string[];
}

/** 能看、能帮着加药的人：me 自己、household 同户成员、authorized 我是授权家属的老人 */
export interface Person {
  id: number;
  name: string;
  me: boolean;
  kind: 'me' | 'household' | 'authorized';
  agreed: boolean;
}

export interface Viewer {
  name: string;
  relation: string;
  kind: 'household' | 'authorized';
  /** 用登记的手机号在居民端绑定过，才真能看到 */
  bound: boolean;
}

export interface Usage {
  who: string;
  dose_min: number | null;
  dose_max: number | null;
  unit: string;
  times_min: number | null;
  times_max: number | null;
  timing: string;
}

export interface Recognized {
  readable: boolean;
  name: string;
  spec: string;
  route: string;
  usages: Usage[];
  as_needed: boolean;
  see_leaflet: boolean;
  usage_text: string;
}

export interface Scan {
  id: number;
  resident_id: number;
  /** photo 拍药盒识别、chat 管家对话里记下的（D-121） */
  source: 'photo' | 'chat';
  result: Recognized;
  label: string;
  disclaimer: string;
}

export interface Med {
  id: number;
  resident_id: number;
  name: string;
  spec: string;
  route: string;
  dose: number | null;
  dose_unit: string;
  times_per_day: number | null;
  timing: string;
  timing_text: string;
  as_needed: boolean;
  note: string;
  from_scan: boolean;
  times: string[];
  start_date: string;
  /** 疗程结束日，一直吃的是 null */
  end_date: string | null;
  stopped: boolean;
  /** 还剩多少、还能吃几天、要不要续药（A5-38）；必要时吃、规格看不出一盒多少的是 null */
  supply: { left: number; days_left: number; refill: boolean } | null;
}

export type DoseStatus = 'pending' | 'taken' | 'missed';

export interface Dose {
  due_at: string;
  status: DoseStatus;
  method: string;
  recorded_at: string | null;
}

export interface MedDetail extends Med {
  history: Dose[];
}

/** 一个提醒时间到哪一步了：还没提醒、发了消息、打了电话、吃了、没吃（A4-36） */
export type SlotState = 'pending' | 'reminded' | 'called' | 'taken' | 'missed';

export interface Today {
  date: string;
  /** 最近连着几次没吃（到 2 次会告诉家属，A4-38） */
  missed_streak: number;
  /** 快吃完要续的药（A5-38） */
  refills: { medication_id: number; name: string; days_left: number }[];
  slots: {
    at: string;
    state: SlotState;
    calls: number;
    reminded_at: string | null;
    taken_at: string | null;
    /** button 自己点的、phone 电话按 1、family 家人帮着记 */
    method: string;
    items: {
      medication_id: number;
      name: string;
      dose: number | null;
      dose_unit: string;
      timing: string;
      status: DoseStatus;
    }[];
  }[];
}

export interface MonthDay {
  date: string;
  day: number;
  taken: number;
  missed: number;
  total: number;
  marker: 'refill' | 'course_end' | 'course_start' | 'taken' | 'missed' | 'due' | '';
  meds: { id: number; name: string; route: string }[];
}

export interface MonthCalendar {
  year: number;
  month: number;
  today: string;
  is_current_month: boolean;
  remaining_doses: number;
  taken_doses: number;
  planned_doses: number;
  days: MonthDay[];
}

export interface Clashes {
  items: { pair: string; with_name: string; risk: string }[];
  advice: string;
  /** 配伍知识经医生或药师审过没有 */
  reviewed: boolean;
}

export type Course = 'long' | 'box' | 'date';

export interface MedIn {
  resident_id?: number;
  scan_id?: number;
  name: string;
  spec: string;
  route: string;
  dose: number | null;
  dose_unit: string;
  times_per_day: number | null;
  timing: string;
  as_needed: boolean;
  note: string;
  times: string[] | null;
  course: Course;
  end_date: string | null;
}

/** 规则里的选项（docs/rules/medication.md），和后端 rules/medication.py 一致 */
export const DOSE_UNITS = ['片', '粒', '袋', 'ml', '滴', '支', '喷', '贴', 'g', 'mg'];
export const TIMINGS: Record<string, string> = {
  '': '不限',
  before_meal: '饭前',
  with_meal: '随餐',
  after_meal: '饭后',
  empty: '空腹',
  bedtime: '睡前',
};
export const COURSES: Record<Course, string> = { long: '一直吃', box: '吃完这盒', date: '吃到某一天' };
export const DEFAULT_TIMES: Record<number, string[]> = {
  1: ['08:00'],
  2: ['08:00', '20:00'],
  3: ['08:00', '12:00', '18:00'],
  4: ['08:00', '12:00', '18:00', '21:00'],
  5: ['07:00', '10:00', '13:00', '16:00', '19:00'],
  6: ['07:00', '10:00', '13:00', '16:00', '19:00', '22:00'],
};
export const BEDTIME = '21:00';
export const PHOTOS_MAX = 2;

const q = (resident?: number) => (resident ? `?resident_id=${resident}` : '');

export const getConsent = () => api<Consent>('/api/medication/consent');
export const agree = () => api<{ agreed: boolean }>('/api/medication/consent', { method: 'POST' });
export const getPeople = () => api<Person[]>('/api/medication/people');
export const getViewers = (resident?: number) => api<Viewer[]>(`/api/medication/viewers${q(resident)}`);
export const getMeds = (resident?: number) => api<Med[]>(`/api/medication/meds${q(resident)}`);
export const getToday = (resident?: number) => api<Today>(`/api/medication/today${q(resident)}`);
export const getMonth = (year: number, month: number, resident?: number) => {
  const extra = resident ? `&resident_id=${resident}` : '';
  return api<MonthCalendar>(`/api/medication/month?year=${year}&month=${month}${extra}`);
};
export const getMed = (id: string) => api<MedDetail>(`/api/medication/meds/${id}`);
export const addMed = (body: MedIn) => api<Med>('/api/medication/meds', { method: 'POST', json: body });
export const setTimes = (id: number, times: string[]) =>
  api<Med>(`/api/medication/meds/${id}/times`, { method: 'PUT', json: { times } });
export const stopMed = (id: number) => api<Med>(`/api/medication/meds/${id}/stop`, { method: 'POST' });
export const getScan = (id: string) => api<Scan>(`/api/medication/scans/${id}`);
/** 点「已经吃了」：今天这个时间的几样药一起记上 */
export const take = (at: string, resident?: number) =>
  api<{ marked: number; today: Today }>('/api/medication/take', {
    method: 'POST',
    json: { resident_id: resident, at },
  });
export const restock = (id: number, body: { boxes?: number; left?: number }) =>
  api<Med>(`/api/medication/meds/${id}/stock`, { method: 'PUT', json: body });

/** 电话提醒怎么称呼（A5-37） */
export interface Voice {
  gender: '' | 'female' | 'male';
  custom: string;
  age: number | null;
  call_name: string;
  phone_tail: string;
  sample: string;
  speech_rate: number;
  play_count: number;
  genders: Record<string, string>;
}
export const getVoice = (resident?: number) => api<Voice>(`/api/medication/voice${q(resident)}`);
export const setVoice = (body: { gender: string; custom: string }, resident?: number) =>
  api<Voice>('/api/medication/voice', { method: 'PUT', json: { resident_id: resident, ...body } });

export const checkClashes = (name: string, route: string, resident?: number) =>
  api<Clashes>('/api/medication/clashes', { method: 'POST', json: { resident_id: resident, name, route } });

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张药盒照片：申请直传表单 → 浏览器直传对象存储，返回存储里的文件编号，识别时带上。 */
export async function uploadPhoto(blob: Blob, resident?: number): Promise<number> {
  const form = await api<UploadForm>('/api/medication/uploads', {
    method: 'POST',
    json: { resident_id: resident, filename: 'box.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'box.jpg');
  const sent = await fetch(form.url, { method: 'POST', body }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重拍');
  return form.id;
}

/** 识别（十几秒）：照片识别完就删 */
export const scan = (fileIds: number[], resident?: number) =>
  api<Scan>('/api/medication/scan', { method: 'POST', json: { resident_id: resident, file_ids: fileIds } });

/** 每次多少：1 片、0.5 片、7.5 ml */
export function doseText(dose: number | null, unit: string) {
  return dose === null ? '适量' : `${dose} ${unit}`;
}

/** 2026-11-20 → 11月20日 */
export function dayText(day: string) {
  const [, m, d] = day.split('-').map(Number);
  return `${m}月${d}日`;
}
