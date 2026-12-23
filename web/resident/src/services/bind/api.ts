import { api } from '../../api/client';

/** 绑定房屋的接口（docs/resident-api.md「绑定」，A3-10、A3-13、A3-14） */

export interface CodeSent {
  cooldown_seconds: number;
  expires_in_seconds: number;
  /** 只有测试环境（开发模式）有：短信通道接好前验证码直接给页面（D-114） */
  dev_code?: string;
}

export const sendCode = (phone: string, login = false) =>
  api<CodeSent>(login ? '/api/resident/login-code' : '/api/resident/phone-code', {
    method: 'POST',
    json: { phone },
  });

export const loginResident = (phone: string, code: string) =>
  api<Bound>('/api/resident/login', { method: 'POST', json: { phone, code } });

export const loginWithPassword = (phone: string, password: string) =>
  api<Bound>('/api/resident/login-password', { method: 'POST', json: { phone, password } });

export const setResidentPassword = (password: string, token?: string) =>
  api<{ ok: boolean }>('/api/resident/set-password', {
    method: 'POST',
    json: { password },
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });

export const resetResidentPassword = (phone: string, code: string, password: string) =>
  api<Bound>('/api/resident/reset-password', { method: 'POST', json: { phone, code, password } });

export const getResident = (signal: AbortSignal) => api<ResidentOut>('/api/resident/me', { signal, cache: 'no-store' });

export type Level = 'building' | 'unit' | 'room';
export interface Option {
  /** 楼栋、房屋是编号；单元是单元号（字符串） */
  id: number | string;
  name: string;
}
export interface Options {
  level: Level;
  options: Option[];
  property_phone: string;
}

export function houseOptions(buildingId?: number, unit?: string) {
  const q = new URLSearchParams();
  if (buildingId !== undefined) q.set('building_id', String(buildingId));
  if (unit !== undefined) q.set('unit', unit);
  const s = q.toString();
  return api<Options>(`/api/resident/houses/options${s ? `?${s}` : ''}`);
}

export interface HouseOut {
  id: number;
  building: string;
  unit: string;
  room: string;
  address: string;
}
export interface ResidentOut {
  id: number;
  name: string;
  phone: string;
  relation: string;
  house: HouseOut;
  bound: boolean;
}
export interface Bound {
  token: string;
  expires_at: string;
  resident: ResidentOut;
  needs_password?: boolean;
  is_new?: boolean;
}

export interface BindIn {
  name: string;
  house_id: number;
  /** 首次绑定带手机号和验证码；再添一套房不带，用已绑定的手机号核对 */
  phone?: string;
  code?: string;
}

export const bind = (body: BindIn) => api<Bound>('/api/resident/bind', { method: 'POST', json: body });
