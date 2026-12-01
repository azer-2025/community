import { api } from './client';

// 营销内容：/api/merchant/marketing（routers/marketing.py，docs/rules/marketing.md）
export type Channel = 'moments' | 'xhs' | 'douyin';
export type Status = 'draft' | 'confirmed' | 'published' | 'withdrawn';
export type Action = 'confirm' | 'publish' | 'withdraw';

export interface Flag {
  word: string;
  start: number;
  end: number;
  category: string;
}

export interface MarketingMeta {
  channels: Record<Channel, string>;
  tones: string[];
  brief_max: number;
  drafts: number;
  images_max: number;
  stores: { id: number; name: string }[];
  products: { id: number; name: string; price_fen: number | null; store_id: number }[];
}

/** 抖音脚本的一个镜头 */
export interface Shot {
  no: number;
  seconds: number;
  scene: string;
  line: string;
}

export interface Stats {
  /** 浏览人次、人数 */
  views: number;
  viewers: number;
  clicks: number;
  clickers: number;
  /** 推给了几户、几个人点开了推送 */
  pushed: number;
  opened: number;
}

export interface Content {
  id: number;
  channel: Channel;
  channel_name: string;
  store_id: number | null;
  /** 小红书笔记的标题 */
  title: string;
  body: string;
  /** 小红书话题，不带 # */
  tags: string[];
  shots: Shot[];
  images: { id: number; url: string }[];
  flagged: Flag[];
  /** 模型最后一行「提示：」，只在刚生成时有 */
  hint: string;
  /** 还要商户继续填的（价格、时间、地址，或稿子里的〔待补〕），D-238 */
  needs?: string[];
  /** 可能是编的：商户没给过的限量、年限、口碑说法，D-238 */
  warnings?: string[];
  brief: { tone?: string; promo?: string; points?: string };
  product_ids: number[];
  status: Status;
  status_name: string;
  /** 确认过的才能复制、导出 */
  exportable: boolean;
  ai_generated: boolean;
  source_id: number | null;
  created_at: string;
  confirmed_at: string | null;
  published_at: string | null;
  pushed_at: string | null;
  stats: Stats | null;
}

export interface PushResult {
  households: number;
  residents: number;
  skipped_full: number;
  per_week: number;
  content: Content;
}

const base = '/api/merchant/marketing';
export const getMeta = () => api<MarketingMeta>(`${base}/meta`);
export const generate = (body: {
  channel: Channel;
  tone: string;
  promo: string;
  points: string;
  product_ids: number[];
  store_id: number | null;
}) => api<Content[]>(`${base}/generate`, { method: 'POST', json: body });
export const checkText = (text: string) =>
  api<{ flagged: Flag[] }>(`${base}/check`, { method: 'POST', json: { text } });
export const listContents = (q: { status?: Status; page?: number } = {}) => {
  const p = new URLSearchParams({ size: '30', page: String(q.page ?? 1) });
  if (q.status) p.set('status', q.status);
  return api<{ total: number; items: Content[] }>(`${base}/contents?${p}`);
};
export const getContent = (id: number) => api<Content>(`${base}/contents/${id}`);
export const saveContent = (id: number, text: string) =>
  api<Content>(`${base}/contents/${id}`, { method: 'PUT', json: { text } });
export const actContent = (id: number, action: Action) =>
  api<Content>(`${base}/contents/${id}/${action}`, { method: 'POST' });
export const copyContent = (id: number) => api<Content>(`${base}/contents/${id}/copy`, { method: 'POST' });

/** 配图返回的多了 image_kind（D-237）：product 画对了商品，scene 是两次没画对退成的场景图 */
export interface ImageAdded extends Content {
  image_kind: 'product' | 'scene';
}

export const addImage = (id: number) => api<ImageAdded>(`${base}/contents/${id}/images`, { method: 'POST' });
export const removeImage = (id: number, fileId: number) =>
  api<Content>(`${base}/contents/${id}/images/${fileId}`, { method: 'DELETE' });
export const pushContent = (id: number) => api<PushResult>(`${base}/contents/${id}/push`, { method: 'POST' });

/** 导出全文（带「（内容由 AI 生成）」）；接口返回纯文字 */
export async function exportText(id: number): Promise<string> {
  const { tokenStore, ApiError } = await import('./client');
  const res = await fetch(`${base}/contents/${id}/export`, {
    headers: { Authorization: `Bearer ${tokenStore.get()}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (data as { detail?: string }).detail || '导出没有成功');
  }
  return res.text();
}
