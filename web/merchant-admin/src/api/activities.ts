import { api } from './client';

/** 商家活动（routers/shop_activity.py）：店员拟稿，店长发布、取消。 */
export type ActivityStatus = 'draft' | 'published' | 'cancelled';
export type ActivityPhase = 'draft' | 'scheduled' | 'live' | 'ended' | 'cancelled';

export interface Activity {
  id: number;
  store_id: number;
  store: string;
  title: string;
  body: string;
  place: string;
  join_mode: string;
  join_mode_name: string;
  fee_fen: number;
  capacity: number;
  joined: number;
  cancel_rule: string;
  poster: string | null;
  thumb: string | null;
  starts_at: string;
  ends_at: string;
  signup_deadline: string | null;
  status: ActivityStatus;
  status_name: string;
  phase: ActivityPhase;
  phase_name: string;
  cancel_reason: string;
  created_by: number;
  creator: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  cancelled_at: string | null;
}

export interface ActivityLimits {
  title: number;
  body: number;
  place: number;
  cancel_rule: number;
  capacity_min: number;
  capacity_max: number;
  fee_max_fen: number;
  reason: number;
}

export interface ActivityList {
  items: Activity[];
  join_modes: { key: string; name: string }[];
  limits: ActivityLimits;
}

export interface ActivityIn {
  store_id: number;
  title: string;
  body: string;
  place: string;
  join_mode: string;
  fee_fen: number;
  capacity: number;
  cancel_rule: string;
  starts_at: string;
  ends_at: string;
  signup_deadline: string | null;
  poster_id?: number;
  poster_thumb_id?: number;
}

export interface PosterOut {
  poster_id: number;
  thumb_id: number;
  poster: string;
  thumb: string;
  width: number;
  height: number;
}

export const getActivities = () => api<ActivityList>('/api/merchant/activities');
export const addActivity = (body: ActivityIn) =>
  api<Activity>('/api/merchant/activities', { method: 'POST', json: body });
export const editActivity = (id: number, body: ActivityIn) =>
  api<Activity>(`/api/merchant/activities/${id}`, { method: 'PUT', json: body });
export const publishActivity = (id: number) =>
  api<Activity>(`/api/merchant/activities/${id}/publish`, { method: 'POST' });
export const cancelActivity = (id: number, reason: string) =>
  api<Activity>(`/api/merchant/activities/${id}/cancel`, { method: 'POST', json: { reason } });

export const uploadPoster = (file: File) => {
  const body = new FormData();
  body.append('file', file, file.name);
  return api<PosterOut>('/api/merchant/activities/poster', { method: 'POST', body });
};
