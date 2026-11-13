import { ApiError, api } from '../../api/client';

/** 宠物管家接口（backend/app/routers/pets.py，D-131）。按户共享。 */

export const BASE = '/s/pets';
const SLOW = () => AbortSignal.timeout(90_000);

export type Species = 'cat' | 'dog' | 'other';
export type CareKind = 'vaccine' | 'deworm_in' | 'deworm_out';

export interface Meta {
  species: Record<Species, string>;
  genders: Record<string, string>;
  care_kinds: Record<CareKind, string>;
  intervals: Record<CareKind, number>;
  young_intervals: Record<CareKind, number>;
  young_days: number;
  remind_before_days: number;
  limits: { pets: number; name: number; question: number };
  disclaimer: string;
}

export interface Due {
  pet_id: number;
  pet_name: string;
  kind: CareKind;
  kind_name: string;
  name: string;
  next_on: string;
  days_left: number;
  overdue: boolean;
}

export interface Pet {
  id: number;
  name: string;
  species: Species;
  species_name: string;
  breed: string;
  gender: string;
  birthday: string | null;
  age: string;
  weight_kg: number | null;
  note: string;
  photo: string | null;
  thumb: string | null;
  due: Due[];
}

export interface Care {
  id: number;
  kind: CareKind;
  kind_name: string;
  name: string;
  done_on: string;
  next_on: string | null;
  days_left: number | null;
  note: string;
}

export interface PetDetail extends Pet {
  cares: Care[];
}

export interface PetIn {
  name: string;
  species: Species;
  breed: string;
  gender: string;
  birthday: string | null;
  weight_kg: number | null;
  note: string;
  photo_file_id?: number;
}

export interface Place {
  id: number;
  name: string;
  sub: string;
  landmark: string;
  distance_m: number;
  tags: string[];
  cover: string | null;
  hospital: boolean;
  phone: string;
  hours: string;
}

export interface Answer {
  id: number;
  pet_id: number | null;
  pet_name: string;
  question: string;
  answer: string;
  urgent: boolean;
  created_at: string;
  label: string;
  disclaimer: string;
  hospitals?: Place[];
}

export const getMeta = () => api<Meta>('/api/pets/meta');
export const getPets = () => api<Pet[]>('/api/pets/pets');
export const getPet = (id: string) => api<PetDetail>(`/api/pets/pets/${id}`);
export const addPet = (body: PetIn) => api<PetDetail>('/api/pets/pets', { method: 'POST', json: body });
export const updatePet = (id: string, body: PetIn) =>
  api<PetDetail>(`/api/pets/pets/${id}`, { method: 'PUT', json: body });
export const deletePet = (id: string) => api<void>(`/api/pets/pets/${id}`, { method: 'DELETE' });
export const addCare = (petId: string, body: { kind: CareKind; name: string; done_on: string; next_on: string }) =>
  api<Care>(`/api/pets/pets/${petId}/cares`, { method: 'POST', json: body });
export const nextDate = (petId: string, kind: CareKind, doneOn: string) =>
  api<{ next_on: string }>(`/api/pets/pets/${petId}/next?kind=${kind}&done_on=${doneOn}`);
export const deleteCare = (id: number) => api<void>(`/api/pets/cares/${id}`, { method: 'DELETE' });
export const getReminders = () => api<Due[]>('/api/pets/reminders');
export const getPlaces = () => api<Place[]>('/api/pets/places');
export const ask = (question: string, petId?: number) =>
  api<Answer>('/api/pets/ask', { method: 'POST', json: { pet_id: petId, question }, signal: SLOW() });
export const getQuestions = () => api<Answer[]>('/api/pets/questions');

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张宠物照片：申请直传表单 → 浏览器直传对象存储，返回文件编号，建档时带上。 */
export async function uploadPhoto(blob: Blob): Promise<number> {
  const form = await api<UploadForm>('/api/pets/uploads', {
    method: 'POST',
    json: { filename: 'pet.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'pet.jpg');
  const sent = await fetch(form.url, { method: 'POST', body }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重新选');
  return form.id;
}

export function todayCn() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 2026-11-12 → 11月12日 */
export function dayText(day: string) {
  const [, m, d] = day.split('-').map(Number);
  return `${m}月${d}日`;
}

/** 还有 3 天 / 今天 / 已经过了 5 天 */
export function dueText(days: number) {
  if (days === 0) return '就是今天';
  return days > 0 ? `还有 ${days} 天` : `已经过了 ${-days} 天`;
}

export function distanceText(m: number) {
  return m < 1000 ? `${m} 米` : `${(m / 1000).toFixed(1)} 公里`;
}
