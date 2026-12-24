import { api } from '../../api/client';
import type { Payment } from '../../pay/api';

/** 社区三模块（D-249）：活动、闲置短借、邻居达人 */
const C = '/api/community';

export interface Event {
  id: number;
  title: string;
  body: string;
  place: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  joined: number;
  status: string;
  status_name: string;
  organizer_type: string;
  organizer_name: string;
}

export interface Item {
  id: number;
  title: string;
  category: string;
  category_name: string;
  description: string;
  price_fen: number;
  photos: string[];
  status: string;
  status_name: string;
  owner_id: number;
  kind?: 'goods' | 'house';
  unit?: string;
  view_count?: number;
  favorited?: boolean;
  place?: string;
  delivery?: string;
  my_order?: string | null;
}

export interface ItemOrder {
  id: number;
  item_id: number;
  buyer_id?: number;
  status: string;
  title?: string;
  price_fen?: number;
  pay_status?: string;
  pay_status_name?: string;
  need_pay?: boolean;
  note?: string;
  at?: string;
}

export interface Talent {
  photos?: string[];
  id: number;
  skills: string[];
  skill_names: string[];
  intro: string;
  price_fen: number;
  price_unit: string;
  service_area: string;
  accepts_home: boolean;
  status: string;
  status_name: string;
  service_count: number;
  rating: number | null;
}

export interface Slot {
  id: number;
  start_at: string;
  end_at: string;
  state: string;
  state_name: string;
}

export const listEvents = () => api<Event[]>(`${C}/events`);
export const createEvent = (json: unknown) => api<Event>(`${C}/events`, { method: 'POST', json });
export const signupEvent = (id: number) => api(`${C}/events/${id}/signup`, { method: 'POST', json: {} });
export const cancelSignup = (id: number) => api(`${C}/events/${id}/signup`, { method: 'DELETE' });

export const updateItem = (id: number, body: Record<string, unknown>) =>
  api<Item>(`${C}/items/${id}`, { method: 'PUT', json: body });

export const relistItem = (id: number) => api<Item>(`${C}/items/${id}/on`, { method: 'POST' });

export const getItem = (id: number) => api<Item>(`${C}/items/${id}`);

export const listItems = (
  opts: { category?: string; kind?: string; q?: string; sort?: string; cursor?: number; limit?: number } = {},
) => {
  const q = new URLSearchParams();
  if (opts.q) q.set('q', opts.q);
  if (opts.sort) q.set('sort', opts.sort);
  if (opts.category) q.set('category', opts.category);
  if (opts.kind) q.set('kind', opts.kind);
  if (opts.cursor) q.set('cursor', String(opts.cursor));
  q.set('limit', String(opts.limit ?? 10));
  return api<Item[]>(`${C}/items?${q.toString()}`);
};
export const createItem = (json: unknown) => api<Item>(`${C}/items`, { method: 'POST', json });
export const requestItem = (id: number, note = '') =>
  api<ItemOrder>(`${C}/items/${id}/request`, { method: 'POST', json: { note } });

export const listTalents = (
  opts: { skill?: string; q?: string; sort?: string; cursor?: number; limit?: number } = {},
) => {
  const q = new URLSearchParams();
  if (opts.q) q.set('q', opts.q);
  if (opts.sort) q.set('sort', opts.sort);
  if (opts.skill) q.set('skill', opts.skill);
  if (opts.cursor) q.set('cursor', String(opts.cursor));
  q.set('limit', String(opts.limit ?? 10));
  return api<Talent[]>(`${C}/talents?${q.toString()}`);
};
export const applyTalent = (json: unknown) => api<Talent>(`${C}/talents/apply`, { method: 'POST', json });
export const slotsOf = (id: number) => api<Slot[]>(`${C}/talents/${id}/slots`);
export const bookTalent = (id: number, slotId: number, note = '') =>
  api<TalentOrder>(`${C}/talents/${id}/book`, { method: 'POST', json: { slot_id: slotId, note } });

/** 活动（D-250）：后台发的 notice，居民侧 */
export interface Activity {
  id: number;
  photos: string[];
  title: string;
  body: string;
  place: string;
  starts_at: string | null;
  ends_at: string | null;
  capacity: number;
  joined: number;
  full: boolean;
  signed: boolean;
  signup_open: boolean;
  waitlisted?: boolean;
  ticket?: string | null;
  checked_in?: boolean;
  kind?: 'activity' | 'notice';
  kind_name?: string;
  source?: 'merchant' | 'property';
  source_name?: string;
  store_id?: number;
  store_name?: string;
  join_mode?: string;
  join_mode_name?: string;
  fee_fen?: number;
  cancel_rule?: string;
}

export function listActivities({
  kind = '',
  cursor,
  limit,
  q,
  mine,
}: {
  kind?: string;
  cursor?: number;
  limit?: number;
  q?: string;
  mine?: boolean;
} = {}) {
  const params = new URLSearchParams({ kind, latest: 'true' });
  if (cursor) params.set('cursor', String(cursor));
  if (limit) params.set('limit', String(limit));
  if (q) params.set('q', q);
  if (mine) params.set('mine', 'true');
  return api<Activity[]>(`${C}/notices?${params}`);
}
export const getActivity = (id: number) => api<Activity>(`${C}/notices/${id}`);
export const signupActivity = (id: number, waitlist = false) =>
  api<{ ok: boolean; waitlisted?: boolean; ahead?: number; already?: boolean }>(
    `${C}/notices/${id}/signup${waitlist ? '?waitlist=true' : ''}`,
    { method: 'POST', json: {} },
  );
export const cancelActivity = (id: number) => api(`${C}/notices/${id}/signup`, { method: 'DELETE' });

export interface Message {
  id: number;
  biz: string;
  title: string;
  body: string;
  link: string;
  at: string;
  read: boolean;
}

export interface ChatThread {
  kind: 'item' | 'talent';
  thread_id: number;
  title: string;
  from_name: string;
  preview: string;
  at: string;
  unread: number;
}

export const listInbox = () => api<{ chats: ChatThread[] }>(`${C}/unread/inbox`);

export const listMessages = () => api<{ items: Message[]; unread: number }>(`${C}/messages`);
export const readMessage = (id: number) => api(`${C}/messages/${id}/read`, { method: 'POST', json: {} });

export interface ItemMessage {
  id: number;
  from_me: boolean;
  body: string;
  at: string;
  read: boolean;
}

export const itemMessages = (id: number) => api<ItemMessage[]>(`${C}/items/${id}/messages`);
export const sendItemMessage = (id: number, body: string) =>
  api(`${C}/items/${id}/messages`, { method: 'POST', json: { body } });

export interface Unread {
  item_messages: number;
  notices: number;
  total: number;
  upcoming?: { id: number; title: string; starts_at: string | null; minutes: number }[];
  latest_item: { item_id: number; item_title: string; from_name: string; body: string; at: string } | null;
}

export const communityUnread = () => api<Unread>(`${C}/unread`);

export interface TalentOrder {
  id: number;
  talent_id: number;
  status: string;
  slot_start: string | null;
  slot_end: string | null;
  note?: string;
  created_at?: string | null;
  buyer_name?: string;
  buyer_house?: string;
  price_fen?: number;
  unit?: string;
  service?: string;
  pay_status?: string;
  pay_status_name?: string;
  need_pay?: boolean;
  pay_no?: string;
  paid_fen?: number;
  refunded_fen?: number;
}

export const talentOrders = () => api<{ as_buyer: TalentOrder[]; as_talent: TalentOrder[] }>(`${C}/talents/my`);
export const acceptTalentOrder = (id: number) => api(`${C}/talents/orders/${id}/accept`, { method: 'POST', json: {} });
export const declineTalentOrder = (id: number) =>
  api(`${C}/talents/orders/${id}/decline`, { method: 'POST', json: {} });
export const finishTalentOrder = (id: number) => api(`${C}/talents/orders/${id}/done`, { method: 'POST', json: {} });
export const cancelTalentOrder = (id: number) => api(`${C}/talents/orders/${id}/cancel`, { method: 'POST', json: {} });

export interface MyItems {
  mine: { id: number; title: string; status: string; review_note?: string; price_fen: number }[];
  bought: {
    id: number;
    item_id: number;
    status: string;
    title?: string;
    price_fen?: number;
    pay_status?: string;
    pay_status_name?: string;
    need_pay?: boolean;
    at: string;
  }[];
  incoming: {
    id: number;
    item_id: number;
    buyer_id: number;
    status: string;
    title?: string;
    price_fen?: number;
    pay_status?: string;
    pay_status_name?: string;
    at: string;
  }[];
}

export const myItems = () => api<MyItems>(`${C}/items/mine`);

export const agreeItemOrder = (id: number) => api(`${C}/items/orders/${id}/agree`, { method: 'POST', json: {} });
export const rejectItemOrder = (id: number) => api(`${C}/items/orders/${id}/reject`, { method: 'POST', json: {} });
export const completeItemOrder = (id: number) => api(`${C}/items/orders/${id}/complete`, { method: 'POST', json: {} });
export const cancelItemOrder = (id: number) => api(`${C}/items/orders/${id}/cancel`, { method: 'POST', json: {} });

export interface CommunityPaymentInfo {
  need_pay: boolean;
  pay_status: string;
  payment: Payment | null;
}

export const getItemOrderPayment = (id: number) => api<CommunityPaymentInfo>(`${C}/items/orders/${id}/payment`);

export const getTalentOrderPayment = (id: number) => api<CommunityPaymentInfo>(`${C}/talents/orders/${id}/payment`);

export const submitReview = (targetType: string, targetId: number, rating: number, text: string) =>
  api('/api/community/reviews', {
    method: 'POST',
    json: { target_type: targetType, target_id: targetId, rating, text },
  });

export const reportTarget = (targetType: string, targetId: number, reason: string) =>
  api('/api/community/reports', { method: 'POST', json: { target_type: targetType, target_id: targetId, reason } });

export interface DraftResult {
  source: 'ai' | 'rule';
  note: string;
  fields: Record<string, string | number>;
}

export const draftFromText = (kind: 'item' | 'activity', text: string) =>
  api<DraftResult>('/api/community/draft', { method: 'POST', json: { kind, text }, timeoutMs: 8_000 });

export const myTalent = () => api<Talent | null>(`${C}/talents/me`);
export const talentSlots = (id: number) => api<Slot[]>(`${C}/talents/${id}/slots`);
export const addSlots = (slots: { start_at: string; end_at: string }[]) =>
  api(`${C}/talents/me/slots`, { method: 'POST', json: { slots } });
export const removeSlot = (slotId: number) => api(`${C}/talents/me/slots/${slotId}`, { method: 'DELETE' });
export const offItem = (id: number) => api(`${C}/items/${id}/off`, { method: 'POST', json: {} });

export interface TalentMessage {
  id: number;
  from_me: boolean;
  body: string;
  at: string;
}

export const talentOrderMessages = (id: number) => api<TalentMessage[]>(`${C}/talents/orders/${id}/messages`);

export const sendTalentOrderMessage = (id: number, body: string) =>
  api(`${C}/talents/orders/${id}/messages`, { method: 'POST', json: { body } });

export const toggleFavorite = (id: number) =>
  api<{ favorited: boolean }>(`${C}/items/${id}/fav`, { method: 'POST', json: {} });

export const listFavorites = () => api<Item[]>(`${C}/items/favorites/mine`);

export interface PolishResult {
  source: 'ai' | 'rule';
  fields: { title: string; description: string };
  note: string;
}

export const polishText = (body: { kind?: string; title?: string; description?: string; text?: string }) =>
  api<PolishResult>('/api/community/draft/polish', { method: 'POST', json: body, timeoutMs: 45_000 });
