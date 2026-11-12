// 登录账号（后台账号与权限，B）
import { useEffect, useState } from 'react';
import { api } from './client';

export type Role =
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'duty'
  | 'cs'
  | 'grid'
  | 'station'
  | 'printer'
  | 'clinic'
  | 'finance';

export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  role_name: string;
}

/** 登录结果：管理员新建或重置过密码的账号不发令牌，要先改密码（B2-09） */
export type LoginResult = { token: string; user: Me } | { must_change_password: true };

export interface PasswordRule {
  min_length: number;
  max_length: number;
  text: string;
}

/** 密码规则（docs/rules/staff.md「密码规则」），从后端取，表单里提示和预检用；以后端检查为准 */
export function usePasswordRule() {
  const [rule, setRule] = useState<PasswordRule | null>(null);
  useEffect(() => {
    api<PasswordRule>('/api/auth/password-rule').then(setRule, () => setRule(null));
  }, []);
  return rule;
}

/** label 用在没填时的提示，如「请输入新密码」 */
export function passwordProblem(password: string, rule: PasswordRule | null, label = '密码'): string | null {
  if (!password) return `请输入${label}`;
  if (!rule) return null;
  if (password.length < rule.min_length) return `密码至少 ${rule.min_length} 位`;
  if (password.length > rule.max_length) return `密码最多 ${rule.max_length} 位`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return '密码要同时有字母和数字';
  return null;
}
