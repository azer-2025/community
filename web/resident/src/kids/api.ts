import { ApiError, api } from '../api/client';

/**
 * 儿童服务共用（D-135）：口语陪练、作文批改、绘本伴读和成长伙伴用同一个儿童令牌、同一份每天时长（docs/rules/children.md）。
 * 这里只调成长伙伴已有的 HTTP 接口（/api/study/...），不引用 services/study 目录里的代码。
 */

export interface KidsStatus {
  used_seconds: number;
  limit_seconds: number;
  left_seconds: number;
  locked: boolean;
  reason: 'time_up' | 'quiet' | 'window' | null;
  message: string;
  rest: boolean;
  beat_seconds: number;
  window: [string, string];
  night_open: boolean;
}

export interface KidChild {
  id: number;
  nickname: string;
  grade: string;
  daily_minutes: number;
}

export const kidsStatus = () => api<KidsStatus>('/api/study/kids/status');
export const kidsBeat = () => api<KidsStatus>('/api/study/kids/beat', { method: 'POST' });
export const kidsMe = () => api<KidChild & { photo_max_mb: number }>('/api/study/kids/me');
export const exitCode = () =>
  api<{ phone: string; dev_code?: string }>('/api/study/kids/exit-code', { method: 'POST' });
export const exitKidsMode = (pin: string) => api('/api/study/kids/exit', { method: 'POST', json: { pin, code: pin } });
export const myChildren = () => api<{ children: KidChild[] }>('/api/study/children');
export const startKidsMode = (id: number, pin?: string) =>
  api<{ token: string }>(`/api/study/children/${id}/kids-mode`, { method: 'POST', json: pin ? { pin } : {} });

/** 423 是后端锁定（时间用完、夜里、不在时段），页面上统一转成锁定页，不弹错误。 */
export const isLocked = (e: unknown) => e instanceof ApiError && e.status === 423;

/** 直传一个文件到对象存储：申请表单（path）→ POST 表单 → 返回 file_id，确认由业务接口做。 */
export async function directUpload(path: string, blob: Blob, filename: string): Promise<number> {
  const form = await api<{ id: number; url: string; fields: Record<string, string> }>(path, {
    method: 'POST',
    json: { filename, content_type: blob.type, size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, filename);
  let res: Response;
  try {
    res = await fetch(form.url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new ApiError(0, '网络断了，没传上去，再试一次吧');
  }
  if (!res.ok) throw new ApiError(res.status, '没传上去，再试一次吧');
  return form.id;
}

/** 浏览器朗读（speechSynthesis）：lang 用 en-US 读英文、zh-CN 读中文。不支持的浏览器返回 false。 */
export function speak(text: string, lang: 'en-US' | 'zh-CN', onEnd?: () => void): boolean {
  if (!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = lang === 'en-US' ? 0.9 : 1;
  if (onEnd) {
    u.onend = onEnd;
    u.onerror = onEnd;
  }
  window.speechSynthesis.speak(u);
  return true;
}

export function stopSpeaking() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
