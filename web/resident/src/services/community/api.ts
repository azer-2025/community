import { ApiError, api } from '../../api/client';
import type { Payment } from '../../pay/api';

/** 邻里社区、附近商圈（D-118，backend/app/routers/community.py、nearby.py） */
const C = '/api/community';
const N = '/api/nearby';

export interface Person {
  id: number;
  nickname: string;
  /** 「1栋 2 单元」或「邻居」，不显示门牌号 */
  where: string;
  /** 头像底色 0～7 */
  tone: number;
  /** 商家（入驻门店）发的帖子、回复：where 是「商家」，点进周边好店的店铺页（D-220） */
  store_id?: number;
}

export interface Me extends Person {
  name_show: 'unit' | 'anon';
  name_shows: Record<string, string>;
  points: number;
  unread: number;
}

export interface Meta {
  topics: Record<string, string>;
  help_kinds: Record<string, string>;
  help_status: Record<string, string>;
  report_reasons: Record<string, string>;
  limits: Record<'title' | 'body' | 'images' | 'help_images' | 'comment' | 'message' | 'nickname' | 'photo_mb', number>;
  me: Me;
}

export type HelpStatus = 'open' | 'taken' | 'solved' | 'closed';

export interface Card {
  id: number;
  kind: 'note' | 'help';
  title: string;
  topic: string;
  topic_name: string;
  help_kind: string;
  help_kind_name: string;
  status: HelpStatus;
  status_name: string;
  pinned: boolean;
  author: Person;
  likes: number;
  favs: number;
  comments: number;
  liked: boolean;
  faved: boolean;
  hidden: string;
  /** 跟哪家入驻门店有关：商家发的是发帖的门店，居民发的是选的「提到的店」（D-220） */
  store: { id: number; name: string } | null;
  created_at: string;
  cover: { url: string; w: number; h: number } | null;
  images: number;
  excerpt?: string;
}

export interface Post extends Omit<Card, 'images' | 'cover'> {
  body: string;
  images: { url: string; thumb: string; w: number; h: number }[];
  mine: boolean;
  offers?: { id: number; helper: Person; created_at: string }[];
  my_offer?: number | null;
  offer_count?: number;
  helper?: Person | null;
  thanked?: boolean;
}

export interface Comment {
  id: number;
  author: Person;
  body: string;
  reply_to: number | null;
  reply_to_name: string | null;
  is_author: boolean;
  can_delete: boolean;
  created_at: string;
}

export interface Thread {
  id: number;
  post: { id: number; title: string; status: HelpStatus; status_name: string };
  me_is_asker: boolean;
  other: Person;
  chosen: boolean;
  messages: { id: number; mine: boolean; body: string; created_at: string }[];
}

export const getMeta = () => api<Meta>(`${C}/meta`);
export const updateMe = (body: { nickname?: string; name_show?: string }) =>
  api<Me>(`${C}/me`, { method: 'PUT', json: body });

export function listPosts(q: {
  kind: 'note' | 'help';
  topic?: string;
  help_kind?: string;
  status?: string;
  mine?: boolean;
  store_id?: number;
  before?: number;
}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '' && v !== false) p.set(k, String(v));
  return api<{ items: Card[]; next: number | null }>(`${C}/posts?${p}`);
}

export const listFavorites = () => api<{ items: Card[] }>(`${C}/favorites`);
export const getPost = (id: number) => api<Post>(`${C}/posts/${id}`);
export const deletePost = (id: number) => api(`${C}/posts/${id}`, { method: 'DELETE' });
export const react = (id: number, kind: 'like' | 'fav', on: boolean) =>
  api<{ likes: number; favs: number; liked: boolean; faved: boolean }>(`${C}/posts/${id}/${kind}`, {
    method: 'PUT',
    json: { on },
  });
export const listComments = (id: number) => api<Comment[]>(`${C}/posts/${id}/comments`);
export const addComment = (id: number, body: string, reply_to: number | null) =>
  api<Comment[]>(`${C}/posts/${id}/comments`, { method: 'POST', json: { body, reply_to } });
export const deleteComment = (id: number) => api(`${C}/comments/${id}`, { method: 'DELETE' });
export const reportPost = (id: number, reason: string) =>
  api<{ ok: true; hidden: boolean }>(`${C}/posts/${id}/report`, { method: 'POST', json: { reason } });

export const checkHelp = (title: string, body: string) =>
  api<{ urgent: 'repair' | 'sos' | null; message: string }>(`${C}/help/check`, {
    method: 'POST',
    json: { title, body },
  });
export const offerHelp = (id: number) => api<Thread>(`${C}/posts/${id}/offer`, { method: 'POST' });
export const listThreads = () => api<{ id: number; post: Thread['post']; chosen: boolean }[]>(`${C}/threads`);
export const getThread = (id: number) => api<Thread>(`${C}/threads/${id}`);
export const sendMessage = (id: number, body: string) =>
  api<Thread>(`${C}/threads/${id}/messages`, { method: 'POST', json: { body } });
export const moveHelp = (id: number, to: HelpStatus, extra: { offer_id?: number; thank?: boolean } = {}) =>
  api<Post>(`${C}/posts/${id}/status`, { method: 'POST', json: { to, ...extra } });

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 申请直传 → 浏览器把照片直传对象存储，返回 file_id。base 是 /api/community 或 /api/nearby。 */
export async function uploadPhoto(base: string, photo: Blob): Promise<number> {
  const form = await api<UploadForm>(`${base}/uploads`, {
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

export const COMMUNITY = C;
/** 周边好店（B 的服务，D-215）：商家帖子、提到的店点进去是 `${SHOPS}/store/门店编号` */
export const SHOPS = '/s/shops';
/** 发帖时能选的「提到的店」：周边好店里的入驻门店 */
export const listStores = () => api<{ id: number; name: string }[]>('/api/resident/shops');
export const NEARBY = N;

export const createPost = (body: {
  kind: 'note' | 'help';
  title: string;
  body: string;
  topic?: string;
  help_kind?: string;
  file_ids: number[];
  /** 提到的店（周边好店里的入驻门店） */
  store_id?: number | null;
}) => api<Post>(`${C}/posts`, { method: 'POST', json: body });

// ---- 附近商圈 ----

export interface NearbyMeta {
  categories: Record<string, string>;
  sorts: Record<string, string>;
  bill: { min_fen: number; max_fen: number };
  limits: { review: number; images: number; photo_mb: number };
}

export interface ShopCard {
  id: number;
  name: string;
  category: string;
  category_name: string;
  sub: string;
  landmark: string;
  distance_m: number;
  avg_fen: number;
  rating: number | null;
  reviews: number;
  tags: string[];
  deal: string;
  cover: string | null;
  joined: boolean;
  /** 入驻门店的编号：周边好店的店铺页 `${SHOPS}/store/门店编号`（D-224）；没入驻是 null */
  store_id: number | null;
}

export interface Shop extends ShopCard {
  address: string;
  phone: string;
  hours: string;
  intro: string;
  photos: string[];
  photo_reviews: number;
  /** 入驻门店在周边好店线上下单的评价有几条：评分、评价数算上了，列表在周边好店的店铺页（D-224） */
  online_reviews: number;
  can_review_order: number | null;
  summary: { text: string; count: number }[] | null;
}

export interface Review {
  id: number;
  author: Person;
  rating: number;
  body: string;
  photos: { url: string; thumb: string }[];
  paid_on: string;
  created_at: string;
  /** 商家回复（入驻门店的店长在商户端回的，D-224）；没回是空串 */
  reply: string;
  reply_at: string | null;
}

export interface BillOrder {
  id: number;
  shop: { id: number; name: string };
  amount_fen: number;
  status: 'unpaid' | 'paid' | 'closed';
  status_name: string;
  pay_no: string;
  paid_at: string | null;
  reviewed: boolean;
  review_block: string;
  pay?: Payment;
}

export const getNearbyMeta = () => api<NearbyMeta>(`${N}/meta`);
export const listShops = (q: { category?: string; sort?: string; q?: string }) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  return api<ShopCard[]>(`${N}/shops?${p}`);
};
export const getShop = (id: number) => api<Shop>(`${N}/shops/${id}`);
export const listReviews = (id: number, photos = false) =>
  api<Review[]>(`${N}/shops/${id}/reviews${photos ? '?photos=true' : ''}`);
export const getSummary = (id: number) => api<{ items: { text: string; count: number }[] }>(`${N}/shops/${id}/summary`);
export const bill = (id: number, amount_fen: number) =>
  api<{ order: BillOrder; pay: Payment }>(`${N}/shops/${id}/bill`, { method: 'POST', json: { amount_fen } });
export const getOrder = (id: number) => api<BillOrder>(`${N}/orders/${id}`);
export const listOrders = () => api<BillOrder[]>(`${N}/orders`);
export const addReview = (orderId: number, body: { rating: number; body: string; file_ids: number[] }) =>
  api<Review>(`${N}/orders/${orderId}/review`, { method: 'POST', json: body });

/** 「3 分钟前」「昨天」「11 月 2 日」 */
export function ago(iso: string): string {
  const t = new Date(iso).getTime();
  const s = (Date.now() - t) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 172800) return '昨天';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} 天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** 300 米 / 1.2 公里 */
export const distance = (m: number) => (m < 1000 ? `${m}m` : `${(m / 1000).toFixed(1)}km`);

/** 数字缩写：1.2万 */
export const count = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n));
