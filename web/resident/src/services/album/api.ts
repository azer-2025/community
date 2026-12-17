import { ApiError, api } from '../../api/client';
import type { Payment } from '../../pay/api';

/** 相册接口（backend/app/routers/album.py）。时间都是带 +08:00 的北京时间。 */

export interface Space {
  used: number;
  total: number;
  percent: number;
  /** 用到提醒线（warn_percent）了 */
  warn: boolean;
  photos: number;
}

export interface Summary {
  house: string;
  /** 业主组 / 租户组 */
  household: string;
  members: string[];
  voice_ready: boolean;
  space: Space & { warn_percent: number };
  upload: { batch_max: number; photo_max_mb: number; types: string[] };
}

export interface Photo {
  id: number;
  thumb: string;
  /** 拍摄时间；照片里没有就是 null，按上传时间排 */
  taken_at: string | null;
  uploaded_at: string;
  /** 时间线分组用的月份 YYYY-MM */
  month: string;
  width: number;
  height: number;
}

export interface PhotoDetail extends Photo {
  url: string;
  uploader: string;
  size: number;
  /** 照片里认出的人物（开了人物识别才有） */
  people: { id: number; name: string }[];
  /** 场景标签 */
  tags: string[];
}

/** 人物识别（A3-31、A3-35） */
export interface FaceStatus {
  on: boolean;
  /** 我是不是户主（业主组的业主、租户组的租户），能开能关 */
  can_manage: boolean;
  /** 业主 / 租户 */
  manager: string;
  /** 谁开的 */
  by: string;
  on_at: string | null;
  version: number;
  items: string[];
  progress: { done: number; total: number };
  /** 我有没有标「这是我」的人物 */
  has_me: boolean;
}

export interface Person {
  id: number;
  name: string;
  photos: number;
  is_me: boolean;
  /** 有家人标了「这是我」 */
  marked: boolean;
  /** 头像：封面照片的缩略图 + 脸在照片里的位置（0～1）和照片宽高比，前端裁 */
  cover: { thumb: string; face: [number, number, number, number]; ratio: number } | null;
}

export interface Scene {
  tag: string;
  photos: number;
  cover: string;
}

export interface Page {
  items: Photo[];
  next_cursor: string | null;
}

export const getSummary = () => api<Summary>('/api/album/summary');

/** 时间线翻页；filter 是只看某个场景（tag=旅行）或某个人（person=3） */
export function getPage(cursor: string | null, filter: { tag?: string; person?: number } = {}) {
  const q = new URLSearchParams();
  if (cursor) q.set('cursor', cursor);
  if (filter.tag) q.set('tag', filter.tag);
  if (filter.person !== undefined) q.set('person', String(filter.person));
  const qs = q.toString();
  return api<Page>(`/api/album/photos${qs ? `?${qs}` : ''}`);
}

export const getFace = () => api<FaceStatus>('/api/album/face');
export const turnOnFace = (version: number) =>
  api<{ on: boolean }>('/api/album/face/consent', { method: 'POST', json: { version } });
export const turnOffFace = () => api<{ on: boolean }>('/api/album/face', { method: 'DELETE' });
export const forgetMe = () => api<{ deleted: number }>('/api/album/face/me', { method: 'DELETE' });
export const getPeople = () => api<{ items: Person[]; others: Person[] }>('/api/album/people');
export const getPerson = (id: number) => api<Person>(`/api/album/people/${id}`);
export const updatePerson = (id: number, body: { name?: string; is_me?: boolean }) =>
  api<Person>(`/api/album/people/${id}`, { method: 'PATCH', json: body });
export const mergePerson = (id: number, into: number) =>
  api<Person>(`/api/album/people/${id}/merge`, { method: 'POST', json: { into } });
export const notThisPerson = (id: number, photoId: number) =>
  api<{ ok: boolean }>(`/api/album/people/${id}/photos/${photoId}`, { method: 'DELETE' });
export const getScenes = () => api<{ items: Scene[]; waiting: number }>('/api/album/tags');
export const getPhoto = (id: string) => api<PhotoDetail & PhotoMore>(`/api/album/photos/${id}`);

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/**
 * 传一张照片：申请直传表单 → 浏览器直传对象存储（XHR，为了拿到进度）→ 登记。
 * 失败抛 ApiError：status 0 是网络断了，可以重传；其他是后端说明了原因的（格式、空间、照片打不开）。
 */
export async function uploadPhoto(file: File, onProgress: (percent: number) => void) {
  const form = await api<UploadForm>('/api/album/uploads', {
    method: 'POST',
    json: { filename: file.name, content_type: file.type, size: file.size },
  });
  await new Promise<void>((resolve, reject) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
    body.append('file', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, '照片没传上去，请重传')));
    xhr.onerror = () => reject(new ApiError(0, '网络断了，没传完'));
    xhr.send(body);
  });
  return api<Photo & { space: Space }>('/api/album/photos', { method: 'POST', json: { file_id: form.id } });
}

export function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

/** 2026-02-16T18:30:00+08:00 → 2026年2月16日 18:30（服务器给的已是北京时间，直接取字面） */
export function formatTime(iso: string, withTime = true) {
  const [, y, m, d, hh, mm] = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/) ?? [];
  const date = `${y}年${Number(m)}月${Number(d)}日`;
  return withTime ? `${date} ${hh}:${mm}` : date;
}

// ---- W4～W5（D-120）：回收站、修复上色、搜索、回忆视频、打包导出 ----

export interface PhotoMore {
  can_delete: boolean;
  can_contribute: boolean;
  /** restore / colorize：这张是修复、上色出来的 */
  fix_kind: string;
  /** 修复出来的照片指回原照片（原照片删了是 null） */
  source: { id: number; thumb: string } | null;
  /** 原照片修复、上色出来的几张 */
  derived: { id: number; kind: string; thumb: string }[];
}

export const deletePhoto = (id: number) => api<{ deleted: number }>(`/api/album/photos/${id}`, { method: 'DELETE' });

export interface TrashPhoto extends Photo {
  deleted_at: string;
  deleted_by: string;
  days_left: number;
  can_restore: boolean;
}
export const getTrash = () => api<{ items: TrashPhoto[]; keep_days: number }>('/api/album/trash');
export const restorePhotos = (ids: number[]) =>
  api<{ restored: number }>('/api/album/trash/restore', { method: 'POST', json: { ids } });
export const erasePhotos = (ids: number[]) =>
  api<{ erased: number }>('/api/album/trash/erase', { method: 'POST', json: { ids } });

export type FixKind = 'restore' | 'colorize';
export const FIX_NAMES: Record<string, string> = { restore: '老照片修复', colorize: '黑白上色' };

export interface FixQuota {
  used: number;
  limit: number;
  left: number;
  resets_on: string;
  price_fen: number;
  kinds: { key: FixKind; name: string }[];
}
export const getFixQuota = () => api<FixQuota>('/api/album/fix/quota');

export interface FixPic {
  id: number;
  thumb: string;
  url: string;
}
export interface Fix {
  id: number;
  kind: FixKind;
  kind_name: string;
  status: 'unpaid' | 'queued' | 'running' | 'done' | 'failed' | 'closed';
  status_name: string;
  free: boolean;
  error: string;
  source: FixPic | null;
  result: FixPic | null;
  pay: Payment | null;
  created_at: string;
  done_at: string | null;
}
export const startFix = (photoId: number, kind: FixKind) =>
  api<Fix>(`/api/album/photos/${photoId}/fix`, { method: 'POST', json: { kind } });
export const getFix = (id: string | number) => api<Fix>(`/api/album/fixes/${id}`);

export interface SearchResult {
  query: string;
  /** llm 管家拆的 / keywords 按关键词拆的（没配大模型或没连上） */
  by: 'llm' | 'keywords';
  summary: string;
  time: string;
  people: { id: number; name: string }[];
  scenes: string[];
  notes: string[];
  total: number;
  items: Photo[];
}
export const searchPhotos = (q: string) => api<SearchResult>(`/api/album/search?q=${encodeURIComponent(q)}`);
export const searchPhotosByVoice = (q: string, within?: number[]) =>
  api<SearchResult>('/api/album/search/voice', {
    method: 'POST',
    json: within ? { q, photo_ids: within } : { q },
  });

export interface Video {
  id: number;
  title: string;
  year: number;
  music: string;
  music_name: string;
  photo_count: number;
  status: 'queued' | 'running' | 'done' | 'failed';
  status_name: string;
  /** 前面还有几段在排 */
  ahead: number;
  by: string;
  error: string;
  seconds: number;
  size: number;
  url: string | null;
  cover: string | null;
  created_at: string;
  done_at: string | null;
  share: { token: string; path: string; expires_at: string; expired: boolean } | null;
  can_delete: boolean;
  photos?: Photo[];
}
export interface VideoOptions {
  years: { year: number; photos: number }[];
  music: { key: string; name: string }[];
  photos_min: number;
  photos_max: number;
  title_max: number;
  seconds: number;
  house: string;
}
export const getVideoOptions = () => api<VideoOptions>('/api/album/videos/options');
export const pickVideoPhotos = (year: number) => api<{ items: Photo[] }>(`/api/album/videos/pick?year=${year}`);
export const createVideo = (body: { year: number; title: string; music: string; photo_ids: number[] }) =>
  api<Video>('/api/album/videos', { method: 'POST', json: body });
export const getVideos = () => api<{ items: Video[] }>('/api/album/videos');
export const getVideo = (id: string | number) => api<Video>(`/api/album/videos/${id}`);
export const deleteVideo = (id: number) => api<{ ok: boolean }>(`/api/album/videos/${id}`, { method: 'DELETE' });
export const shareVideo = (id: number) =>
  api<NonNullable<Video['share']>>(`/api/album/videos/${id}/share`, { method: 'POST' });
export const unshareVideo = (id: number) => api<{ ok: boolean }>(`/api/album/videos/${id}/share`, { method: 'DELETE' });

export interface Export {
  id: number;
  status: 'queued' | 'running' | 'done' | 'failed' | 'expired';
  photos: number;
  size: number;
  error: string;
  created_at: string;
  done_at: string | null;
  expires_at: string | null;
  url: string | null;
}
export const getExport = () => api<{ export: Export | null; photos: number }>('/api/album/export');
export const startExport = () =>
  api<{ export: Export | null; photos: number }>('/api/album/export', { method: 'POST' });
