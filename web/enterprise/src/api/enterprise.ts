// 企业端账号与成员（A2-38～A2-40，接口见 backend/app/routers/enterprise.py）
import { api } from './client';

/** 企业端角色（docs/rules/enterprise.md） */
export type Role = 'admin' | 'member';

export interface Member {
  id: number;
  name: string;
  phone: string;
  role: Role;
  role_name: string;
  department_id: number | null;
  department: string;
  active: boolean;
  created_at: string;
}

export interface Enterprise {
  id: number;
  name: string;
  credit_code: string;
  address: string;
  headcount: number | null;
  industry: string;
}

export interface Me {
  member: Member;
  enterprise: Enterprise;
}

export interface Department {
  id: number;
  name: string;
  /** 启用中的成员数 */
  members: number;
}

export interface Choice {
  enterprise_id: number;
  enterprise: string;
  role_name: string;
}

/** 登录结果：手机号在几家企业里又没选时返回 choose */
export type LoginResult = { token: string; me: Me } | { choose: Choice[] };

export const sendCode = (phone: string) =>
  api<{ resend_seconds: number; dev_code?: string }>('/api/enterprise/auth/code', { method: 'POST', json: { phone } });

export const login = (phone: string, code: string, enterprise_id?: number) =>
  api<LoginResult>('/api/enterprise/auth/login', { method: 'POST', json: { phone, code, enterprise_id } });
