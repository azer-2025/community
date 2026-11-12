import { ApiError, api } from './client';

/**
 * 商户在邻里社区（D-220，docs/rules/shop.md「社区动态与回复」，backend/app/routers/shop.py 的 /community）：
 * 以门店身份发帖、看居民提到本店的帖子、在跟本店有关的帖子下回复。帖子、评论就是居民端邻里社区的。
 */
const B = '/api/merchant/shop/community';

/** 本店发的 / 居民提到本店的 */
export type Who = 'store' | 'resident';

export interface Author {
  nickname: string;
  /** 居民是「1栋 2 单元」或「邻居」；门店是「商家」 */
  where: string;
  /** 头像底色 0～7 */
  tone: number;
  store_id?: number;
}

export interface CommunityMeta {
  topics: Record<string, string>;
  /** 能用哪些门店发（店员只有本门店） */
  stores: { id: number; name: string }[];
  limits: Record<'title' | 'body' | 'images' | 'comment' | 'photo_mb' | 'per_day', number>;
  counts: { mentions: number; store_posts: number; waiting: Record<Who, number> };
}

export interface CommunityCard {
  id: number;
  title: string;
  excerpt: string;
  topic: string;
  topic_name: string;
  author: Author;
  by_store: boolean;
  store: { id: number; name: string };
  cover: { url: string; w: number; h: number } | null;
  images: number;
  likes: number;
  favs: number;
  comments: number;
  /** 空 = 正常；report 举报满 / image 照片没过 / staff 物业隐藏 */
  hidden: string;
  hidden_name: string;
  /** 居民最后一条评论比本店最后一条回复晚 */
  waiting: boolean;
  created_at: string;
}

export interface CommunityComment {
  id: number;
  author: Author;
  by_store: boolean;
  body: string;
  reply_to: number | null;
  reply_to_name: string | null;
  can_delete: boolean;
  created_at: string;
}

export interface CommunityDetail extends CommunityCard {
  body: string;
  photos: { url: string; thumb: string; w: number; h: number }[];
  comment_list: CommunityComment[];
}

export const getCommunityMeta = () => api<CommunityMeta>(`${B}/meta`);
export const getCommunityPosts = (who: Who, before?: number) =>
  api<{ items: CommunityCard[]; next: number | null }>(`${B}/posts?who=${who}${before ? `&before=${before}` : ''}`);
export const getCommunityPost = (id: number) => api<CommunityDetail>(`${B}/posts/${id}`);
export const addCommunityPost = (body: {
  store_id: number;
  title: string;
  body: string;
  topic: string;
  file_ids: number[];
}) => api<CommunityDetail>(`${B}/posts`, { method: 'POST', json: body });
export const deleteCommunityPost = (id: number) => api(`${B}/posts/${id}`, { method: 'DELETE' });
export const replyCommunity = (id: number, body: string, reply_to: number | null) =>
  api<CommunityDetail>(`${B}/posts/${id}/comments`, { method: 'POST', json: { body, reply_to } });
export const deleteCommunityComment = (id: number) => api(`${B}/comments/${id}`, { method: 'DELETE' });

/** 申请直传 → 浏览器把照片直传对象存储，返回 file_id（和居民发帖同一个桶） */
export async function uploadCommunityPhoto(photo: Blob): Promise<number> {
  const form = await api<{ id: number; url: string; fields: Record<string, string> }>(`${B}/uploads`, {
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
  return form.id;
}

/** 手机拍的照片先缩到长边 2048 的 JPEG 再传（和居民端一样） */
export async function shrinkPhoto(file: File, longSide = 2048): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('请选一张照片');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error('这张照片打不开，请换一张');
    });
    const scale = Math.min(1, longSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('暂时处理不了这张照片，请换一张');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
    if (!blob) throw new Error('暂时处理不了这张照片，请换一张');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 社区帖子有变化（发了、删了、回复了）：社区页收到后重新拉列表和标签上的数 */
export const COMMUNITY_CHANGED = 'mc-community-changed';
export const communityChanged = () => window.dispatchEvent(new Event(COMMUNITY_CHANGED));
