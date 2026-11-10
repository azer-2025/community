import { ApiError, api } from '../../api/client';

/** AI 绘画接口（backend/app/routers/drawing.py），居民令牌由 api() 带上。 */

export type WorkKind = 'avatar' | 'card' | 'animate';
export type WorkStatus = 'queued' | 'running' | 'done' | 'failed';

export interface Quota {
  used: number;
  limit: number;
  left: number;
  /** 下月 1 日，YYYY-MM-DD */
  resets_on: string;
}

export interface CardTemplate {
  key: string;
  name: string;
  /** 贺卡上的大字 */
  title: string;
  /** 贺卡底色、大字颜色 */
  paper: string;
  ink: string;
  greetings: string[];
}

export interface DrawingMeta {
  styles: { key: string; name: string }[];
  templates: CardTemplate[];
  kinds: Record<WorkKind, { name: string; cost: number; open: boolean }>;
  quota: Quota;
  photo_max_mb: number;
  greeting_max: number;
}

export interface Work {
  id: number;
  kind: WorkKind;
  kind_name: string;
  style: string;
  style_name: string;
  /** 贺卡祝福语 */
  text: string;
  cost: number;
  status: WorkStatus;
  status_name: string;
  created_at: string;
  done_at: string | null;
  /** 原照片、作品图片的临时链接（10 分钟有效）。作品图是原尺寸 WebP，thumbs 是长边 480 像素的缩略图，和 images 一一对应 */
  photo: string | null;
  images: string[];
  thumbs: string[];
  /** 失败时给居民看的一句话 */
  error: string;
  /** 排队中、生成中才有：前面还有几件、大约还要等几秒 */
  ahead?: number;
  wait_seconds?: number;
}

export interface WorkPage {
  total: number;
  counts: Record<WorkKind, number>;
  page: number;
  size: number;
  items: Work[];
}

const BASE = '/api/drawing';

export const getMeta = () => api<DrawingMeta>(`${BASE}/meta`);

export const getWork = (id: number) => api<Work>(`${BASE}/works/${id}`);

export const listWorks = (kind: WorkKind | '' = '', page = 1, size = 30) =>
  api<WorkPage>(`${BASE}/works?${new URLSearchParams({ kind, page: String(page), size: String(size) })}`);

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/**
 * 生成一件作品：申请直传表单 → 浏览器把照片直传对象存储 → 提交风格或模板。
 * 失败抛 ApiError，message 可以直接给居民看（次数用完、格式不对、网络断了）。
 */
export async function createWork(kind: WorkKind, style: string, photo: Blob, text = '') {
  const form = await api<UploadForm>(`${BASE}/uploads`, {
    method: 'POST',
    json: { filename: 'photo.jpg', content_type: photo.type, size: photo.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', photo, 'photo.jpg');
  let res: Response;
  try {
    res = await fetch(form.url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new ApiError(0, '网络断了，照片没传上去，请再试一次');
  }
  if (!res.ok) throw new ApiError(res.status, '照片没传上去，请再试一次');
  return api<Work & { quota: Quota }>(`${BASE}/works`, {
    method: 'POST',
    json: { kind, style, text, file_id: form.id },
  });
}
