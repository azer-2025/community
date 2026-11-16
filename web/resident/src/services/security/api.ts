import { api } from '../../api/client';

/** 家庭安防 · 居民端（backend/app/routers/security_home.py 的 /api/security，D-104、D-137）。 */

export const BASE = '/s/security';

export type DeviceKind = 'camera' | 'gas' | 'smoke' | 'door';
export type Level = 'info' | 'warn' | 'danger';
export type EventStatus = 'new' | 'handled' | 'false_alarm';

export interface Device {
  id: number;
  no: string;
  kind: DeviceKind;
  kind_name: string;
  name: string;
  bound_at: string | null;
  last_seen: string | null;
  /** 这种设备能报的事件（模拟器用） */
  events: { kind: string; name: string }[];
}

export interface Arm {
  armed: boolean;
  changed_by: string;
  changed_at: string | null;
}

export interface SecEvent {
  id: number;
  kind: string;
  kind_name: string;
  level: Level;
  level_name: string;
  at: string;
  detail: string;
  device: { id: number; no: string; kind: DeviceKind; kind_name: string; name: string };
  /** 截图的临时链接（会过期，不要存） */
  snapshot: string | null;
  has_snapshot: boolean;
  snapshot_purged: boolean;
  /** 事件来时是不是布防 */
  armed: boolean;
  /** 推给了几个人；撤防时只记不推的是 0 */
  notified: number;
  ticket: { id: number; no: string; status_name: string } | null;
  status: EventStatus;
  status_name: string;
  handled_by: string;
  handled_at: string | null;
  /** AI 看图说明 */
  ai_note: string;
  simulated: boolean;
}

export interface SecHome {
  arm: Arm;
  devices: Device[];
  pending: number;
  pending_danger: number;
  recent: SecEvent[];
  /** 演示环境：显示「模拟一个事件」 */
  simulate: boolean;
}

export interface Meta {
  device_types: Record<DeviceKind, string>;
  devices_max: number;
  snapshot_days: number;
  simulate: boolean;
}

export const getHome = () => api<SecHome>('/api/security/home');
export const getMeta = () => api<Meta>('/api/security/meta');
export const getDevices = () => api<Device[]>('/api/security/devices');
export const bindDevice = (body: { no: string; kind: DeviceKind; name: string }) =>
  api<Device>('/api/security/devices', { method: 'POST', json: body });
export const unbindDevice = (id: number) => api<void>(`/api/security/devices/${id}`, { method: 'DELETE' });
export const setArm = (armed: boolean) => api<Arm>('/api/security/arm', { method: 'POST', json: { armed } });
export const getEvents = (status = '', before?: number) => {
  const q = new URLSearchParams();
  if (status) q.set('status', status);
  if (before) q.set('before', String(before));
  const s = q.toString();
  return api<{ items: SecEvent[]; next: number | null }>(`/api/security/events${s ? `?${s}` : ''}`);
};
export const getEvent = (id: string) => api<SecEvent>(`/api/security/events/${id}`);
export const markEvent = (id: number, status: 'handled' | 'false_alarm') =>
  api<SecEvent>(`/api/security/events/${id}/mark`, { method: 'POST', json: { status } });
export const describeEvent = (id: number) => api<SecEvent>(`/api/security/events/${id}/describe`, { method: 'POST' });
export const simulate = (deviceId: number, kind: string) =>
  api<SecEvent>(`/api/security/devices/${deviceId}/simulate`, { method: 'POST', json: { kind } });

/** 「刚刚」「12 分钟前」「今天 21:03」「11月10日 08:15」 */
export function ago(iso: string): string {
  const t = new Date(iso);
  const mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hm = t.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (new Date().toDateString() === t.toDateString()) return `今天 ${hm}`;
  return `${t.getMonth() + 1}月${t.getDate()}日 ${hm}`;
}
