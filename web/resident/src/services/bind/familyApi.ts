import { api } from '../../api/client';
import type { PilotMeta } from '../../components';

const ROOT = '/api/resident/family';

export interface Invitation {
  id: string;
  name: string | null;
  phone: string | null;
  outgoing: boolean;
  state: 'pending' | 'active';
  share_checkin: boolean;
  allow_checkin_reminder: boolean;
  expires_at: string | null;
}

export interface FamilyData extends PilotMeta {
  can_share_checkin: boolean;
  items: Invitation[];
}

export const getFamily = (signal: AbortSignal) => api<FamilyData>(ROOT, { signal, cache: 'no-store' });

export interface FamilyCheckin {
  id: string;
  elder_id?: number | null;
  name: string;
  reported_today: boolean;
  last_checkin_at: string | null;
  last_checkin_day: string | null;
  source?: string | null;
  away?: boolean;
  away_until?: string | null;
  cooldown_seconds?: number | null;
  reminder_status: 'available' | 'sent' | 'cooldown' | 'away' | 'unavailable';
}

export interface FamilyCheckinList extends PilotMeta {
  items: FamilyCheckin[];
}

export const getFamilyCheckins = (signal: AbortSignal) =>
  api<FamilyCheckinList>(`${ROOT}/checkins`, { signal, cache: 'no-store' });

export const inviteFamily = (phone: string, share_checkin: boolean) =>
  api<Invitation>(`${ROOT}/invitations`, { method: 'POST', json: { phone, share_checkin } });

export const previewInvite = (id: string, signal: AbortSignal) =>
  api<Invitation>(`${ROOT}/invitations/${id}`, { signal, cache: 'no-store' });

export const acceptInvite = (id: string) => api<Invitation>(`${ROOT}/invitations/${id}/accept`, { method: 'POST' });

export const revokeInvite = (id: string) => api<void>(`${ROOT}/invitations/${id}`, { method: 'DELETE' });

export const setReminderPermission = (id: string, allowed: boolean) =>
  api<{ allow_checkin_reminder: boolean }>(`${ROOT}/invitations/${id}/reminder-permission`, {
    method: 'PATCH',
    json: { allowed },
  });

export interface CheckinReminderReply {
  status: 'sent' | 'already_sent' | 'already_reported' | 'away' | 'cooldown';
  cooldown_seconds?: number | null;
  retry_after_seconds?: number | null;
}

export const sendCheckinReminder = (id: string) =>
  api<CheckinReminderReply>(`${ROOT}/invitations/${id}/reminder`, {
    method: 'POST',
  });

export const getSharedCheckin = (id: string, signal: AbortSignal) =>
  api<{ name: string; last_checkin_at: string | null }>(`${ROOT}/invitations/${id}/checkin`, {
    signal,
    cache: 'no-store',
  });
