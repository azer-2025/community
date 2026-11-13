import { ApiError, api } from '../../api/client';

/** 邻里闲置（A，D-132）：接口见 backend/app/routers/swap.py，规则见 docs/rules/swap.md。 */
export const BASE = '/s/swap';
const A = '/api/swap';
/** 识图估价要十几秒，比默认的 20 秒超时放宽 */
const SLOW = 90_000;

export interface Meta {
  categories: Record<string, string>;
  conditions: Record<string, string>;
  limits: {
    photos_min: number;
    photos_max: number;
    title: number;
    description: number;
    pickup: number;
    price_max: number;
    note: number;
  };
  banned: string[];
  pay: string;
}

export interface PhotoLink {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
}

export interface Draft {
  name: string;
  category: string;
  condition: string;
  price: number;
  title: string;
  description: string;
  banned: string;
}

export interface Recognized {
  photos: PhotoLink[];
  draft: Draft | null;
  error: string;
  label: string;
  price_hint: string;
}

export type Status = 'on' | 'reserved' | 'sold' | 'off';

export interface Brief {
  id: number;
  title: string;
  category: string;
  category_text: string;
  condition_text: string;
  price: number;
  free: boolean;
  status: Status;
  status_text: string;
  cover: PhotoLink | null;
  seller: string;
  building: string;
  want_count: number;
  created_at: string;
}

export interface Want {
  id: number;
  item_id: number;
  name: string;
  building: string;
  note: string;
  status: 'waiting' | 'chosen' | 'passed' | 'withdrawn';
  status_text: string;
  phone: string | null;
  created_at: string;
}

export interface Item extends Brief {
  description: string;
  condition: string;
  pickup: string;
  photos: PhotoLink[];
  mine: boolean;
  ai_assisted: boolean;
  seller_phone: string | null;
  my_want: Want | null;
  wants: Want[] | null;
  pay: string;
}

export interface ItemBody {
  photo_ids: number[];
  title: string;
  description: string;
  category: string;
  condition: string;
  price: number;
  pickup: string;
  ai: Draft | null;
}

export const getMeta = () => api<Meta>(`${A}/meta`);
export const recognize = (file_ids: number[]) =>
  api<Recognized>(`${A}/recognize`, { method: 'POST', json: { file_ids }, signal: AbortSignal.timeout(SLOW) });
export const publish = (body: ItemBody) => api<Item>(`${A}/items`, { method: 'POST', json: body });

export function listItems(filter: { category?: string; free?: boolean; q?: string; before?: number }) {
  const q = new URLSearchParams();
  if (filter.category) q.set('category', filter.category);
  if (filter.free) q.set('free', 'true');
  if (filter.q) q.set('q', filter.q);
  if (filter.before) q.set('before', String(filter.before));
  const qs = q.toString();
  return api<{ items: Brief[]; next: number | null }>(`${A}/items${qs ? `?${qs}` : ''}`);
}

export const getItem = (id: string | number) => api<Item>(`${A}/items/${id}`);
export const wantItem = (id: number, note: string) =>
  api<Item>(`${A}/items/${id}/wants`, { method: 'POST', json: { note } });
export const chooseWant = (id: number, want_id: number) =>
  api<Item>(`${A}/items/${id}/choose`, { method: 'POST', json: { want_id } });
export const releaseItem = (id: number) => api<Item>(`${A}/items/${id}/release`, { method: 'POST' });
export const markSold = (id: number) => api<Item>(`${A}/items/${id}/sold`, { method: 'POST' });
export const takeOff = (id: number) => api<Item>(`${A}/items/${id}/off`, { method: 'POST' });
export const getMine = () => api<{ items: Brief[] }>(`${A}/mine`);
export const getMyWants = () => api<{ items: (Want & { item: Brief })[] }>(`${A}/wants`);
export const withdrawWant = (id: number) => api<Want>(`${A}/wants/${id}`, { method: 'DELETE' });

export function priceText(price: number) {
  if (price === 0) return '免费送';
  return `¥${Number.isInteger(price) ? price : price.toFixed(2)}`;
}

export function ago(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  return iso.slice(0, 10);
}

/** 出错时给居民看的一句话：慢接口自己设的超时到了，浏览器报的是英文，换成中文 */
export function errText(e: unknown) {
  return e instanceof ApiError ? e.message : '等的时间太长了，请稍后再试';
}
