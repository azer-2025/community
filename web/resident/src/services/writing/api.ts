/**
 * 写作翻译的接口（backend/app/routers/writing.py 的 /api/writing/...，D-136）：写作、翻译、润色校对、拍照取字、
 * 历史记录、本月用量（一期不收费，只记录）。
 */
import { api } from '../../api/client';

export const BASE = '/s/writing';

export type Mode = 'write' | 'translate' | 'polish';

export interface Brief {
  id: number;
  mode: Mode;
  mode_name: string;
  title: string;
  scene: string;
  tone: string;
  source_lang: string;
  target_lang: string;
  preview: string;
  from_photo: boolean;
  tokens: number;
  created_at: string;
}

export interface Rec extends Brief {
  source: string;
  result: string;
  copy: string;
  label: string;
  changes: { from: string; to: string; why: string }[];
  diff: { op: 'eq' | 'del' | 'ins'; text: string }[];
}

export interface Meta {
  modes: Record<Mode, string>;
  scenes: Record<string, string>;
  tones: Record<string, string>;
  lengths: Record<string, string>;
  languages: Record<string, string>;
  text_max: number;
  points_max: number;
}

export interface Usage {
  month_calls: number;
  month_tokens: number;
  price_per_call: number;
  free: boolean;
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

export const getMeta = () => api<Meta>('/api/writing/meta');
export const getUsage = () => api<Usage>('/api/writing/usage');
export const write = (body: { scene: string; tone: string; length: string; to: string; points: string }) =>
  slow<Rec>('/api/writing/write', { json: body });
export const translate = (body: { text: string; source: string; target: string; from_photo: boolean }) =>
  slow<Rec>('/api/writing/translate', { json: body });
export const polish = (body: { text: string; from_photo: boolean }) => slow<Rec>('/api/writing/polish', { json: body });
export function ocr(photo: Blob): Promise<{ text: string }> {
  const body = new FormData();
  body.append('photo', photo, 'photo.jpg');
  return slow<{ text: string }>('/api/writing/ocr', { body });
}
export const getRecords = (mode: string) => api<{ items: Brief[] }>(`/api/writing/records?mode=${mode}`);
export const getRecord = (id: number) => api<Rec>(`/api/writing/records/${id}`);
export const deleteRecord = (id: number) => api<void>(`/api/writing/records/${id}`, { method: 'DELETE' });

export const rewriteFragment = (id: number, paragraph: string, goal: string) =>
  slow<{ text: string }>(`/api/writing/records/${id}/rewrite`, { json: { paragraph, goal } });
export const saveFinalDraft = (id: number, draft: string) =>
  api<Rec>(`/api/writing/records/${id}/finalize`, { method: 'POST', json: { draft } });

export function timeText(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
