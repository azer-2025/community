/**
 * 私人助理的接口（backend/app/routers/assistant.py 的 /api/assistant/...，D-136）：
 * 一句话解析、事项增删改、今日、日历、待办勾选、起草。数据存中台，换设备登录同一位居民即同步。
 */
import { api } from '../../api/client';

export const BASE = '/s/assistant';

export type Kind = 'event' | 'reminder' | 'todo';

export interface Item {
  id: number;
  kind: Kind;
  kind_name: string;
  title: string;
  note: string;
  day: string | null;
  time: string;
  end_time: string;
  remind_before: number | null;
  remind_at: string | null;
  reminded_at: string | null;
  done: boolean;
  done_at: string | null;
  said: string;
  created_at: string;
  updated_at: string;
}

export interface ItemForm {
  kind: Kind;
  title: string;
  note: string;
  day: string | null;
  time: string;
  end_time: string;
  remind_before: number | null;
  said: string;
}

export interface Parsed extends ItemForm {
  missing: ('day' | 'time')[];
}

export interface Today {
  date: string;
  schedule: Item[];
  todos: Item[];
  done: Item[];
  upcoming: Item[];
}

export interface Draft {
  id: number;
  kind: 'message' | 'email';
  kind_name: string;
  scene: string;
  scene_name: string;
  tone: string;
  to: string;
  points: string;
  subject: string;
  content: string;
  copy: string;
  label: string;
  created_at: string;
}

export interface Meta {
  kinds: Record<Kind, string>;
  remind_before: Record<string, string>;
  default_remind_before: Record<Kind, number>;
  draft_kinds: Record<string, string>;
  draft_scenes: Record<string, string>;
  draft_tones: Record<string, string>;
  say_max: number;
  points_max: number;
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

let metaCache: Promise<Meta> | undefined;
export const getMeta = () => {
  metaCache ??= api<Meta>('/api/assistant/meta').catch((e) => {
    metaCache = undefined;
    throw e;
  });
  return metaCache;
};
export const parseSay = (text: string) => slow<Parsed>('/api/assistant/parse', { json: { text } });
export const getToday = () => api<Today>('/api/assistant/today');
export const getRange = (start: string, end: string) =>
  api<{ items: Item[] }>(`/api/assistant/items?start=${start}&end=${end}`);
export const getTodos = () => api<{ open: Item[]; done: Item[] }>('/api/assistant/todos');
export const getItem = (id: number) => api<Item>(`/api/assistant/items/${id}`);
export const createItem = (body: ItemForm) => api<Item>('/api/assistant/items', { method: 'POST', json: body });
export const updateItem = (id: number, body: ItemForm) =>
  api<Item>(`/api/assistant/items/${id}`, { method: 'PUT', json: body });
export const setDone = (id: number, done: boolean) =>
  api<Item>(`/api/assistant/items/${id}/done`, { method: 'POST', json: { done } });
export const deleteItem = (id: number) => api<void>(`/api/assistant/items/${id}`, { method: 'DELETE' });

export const createDraft = (body: { kind: string; scene: string; tone: string; to: string; points: string }) =>
  slow<Draft>('/api/assistant/drafts', { json: body });
export const getDrafts = () => api<{ items: Draft[] }>('/api/assistant/drafts');
export const getDraft = (id: number) => api<Draft>(`/api/assistant/drafts/${id}`);
export const deleteDraft = (id: number) => api<void>(`/api/assistant/drafts/${id}`, { method: 'DELETE' });

// ---- 日期：一律按北京时间 ----

const CN_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' });

/** 北京时间的今天，YYYY-MM-DD */
export const cnToday = () => CN_DATE.format(new Date());

/** YYYY-MM-DD 加减天数（按日历算，不受时区影响） */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 星期几：0 是周一 */
export const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
const WEEK = '一二三四五六日';
export const weekName = (day: string) => `周${WEEK[weekday(day)]}`;

export function dayLabel(day: string | null): string {
  if (!day) return '不定日子';
  const today = cnToday();
  const names: Record<string, string> = {
    [addDays(today, -1)]: '昨天',
    [today]: '今天',
    [addDays(today, 1)]: '明天',
    [addDays(today, 2)]: '后天',
  };
  const [, m, d] = day.split('-').map(Number);
  return names[day] ?? `${m}月${d}日 ${weekName(day)}`;
}

export function whenText(i: Pick<Item, 'kind' | 'day' | 'time' | 'end_time'>): string {
  const t = i.time ? (i.end_time ? `${i.time}–${i.end_time}` : i.time) : i.kind === 'event' ? '全天' : '';
  return `${dayLabel(i.day)} ${t}`.trim();
}

/** 日程按时间排，没定时间的在后面 */
export const byTime = (a: Item, b: Item) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.id - b.id;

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
