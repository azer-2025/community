// 商户端账号与入驻：/api/merchant（routers/merchant.py）
import { api } from './client';
export type Role = 'owner' | 'clerk';
export type MerchantStatus = 'pending' | 'approved' | 'rejected' | 'disabled';

export interface Store {
  id: number;
  name: string;
  address: string;
  phone: string;
  hours: string;
}

export interface Me {
  user: { id: number; name: string; phone: string; role: Role; role_name: string; notify: NotifyState };
  merchant: {
    id: number;
    name: string;
    credit_code: string;
    category: string;
    contact_name: string;
    contact_phone: string;
    status: MerchantStatus;
    status_name: string;
    usable: boolean;
    reject_reason: string;
    license_url: string | null;
    store_list: Store[];
    /** 技能开关（店长在「技能」里改，整个商户一份） */
    skills: Record<string, boolean>;
    created_at: string;
  };
}

/** 入驻资料：商户和第一家门店 */
export interface Application {
  name: string;
  credit_code: string;
  contact_name: string;
  category: string;
  store_name: string;
  store_address: string;
  store_hours: string;
}

export const CATEGORIES = ['餐饮', '便利店', '生鲜', '烘焙', '理发美容', '洗衣', '其他'];

/** 门店与店员（D-218）：店长管 */
export interface StoreFull extends Store {
  is_open: boolean;
}

export interface StaffUser {
  id: number;
  name: string;
  phone: string;
  role: 'owner' | 'clerk';
  role_name: string;
  store_id: number | null;
  store: string;
  active: boolean;
  last_login_at: string | null;
}

export const getStaff = () => api<{ stores: StoreFull[]; users: StaffUser[] }>('/api/merchant/staff');
export const addClerk = (body: { name: string; phone: string; store_id: number }) =>
  api<StaffUser>('/api/merchant/staff', { method: 'POST', json: body });
export const editClerk = (id: number, body: { name?: string; store_id?: number; active?: boolean }) =>
  api<StaffUser>(`/api/merchant/staff/${id}`, { method: 'PUT', json: body });
export const editStore = (id: number, body: { hours?: string; phone?: string; is_open?: boolean }) =>
  api<StoreFull>(`/api/merchant/stores/${id}`, { method: 'PUT', json: body });

/** 操作日志（D-221，docs/rules/merchant.md「操作日志」）：店长看 */
export interface LogItem {
  id: number;
  who: string;
  role: string;
  action: string;
  action_name: string;
  group: string;
  target: string;
  detail: string;
  store: string;
  created_at: string;
}
export interface LogPage {
  items: LogItem[];
  next: number | null;
  groups: string[];
  people: { id: number; name: string; role: string }[];
  days: number;
}
export const getLogs = (q: { group?: string; user_id?: number; before?: number }) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
  return api<LogPage>(`/api/merchant/logs?${p}`);
};

/** 通知开关（docs/rules/merchant.md「通知」）：每个账号自己的，存在中台，换手机一样 */
export type NotifyKey = 'orders' | 'reviews' | 'report' | 'review';
export type NotifyState = Record<NotifyKey, boolean>;
export const putNotify = (changes: Partial<NotifyState>) =>
  api<NotifyState>('/api/merchant/notify', { method: 'PUT', json: changes });
/** 技能开关（「技能」）：只有店长能改；返回全部技能的开关 */
export const putSkills = (changes: Record<string, boolean>) =>
  api<Record<string, boolean>>('/api/merchant/skills', { method: 'PUT', json: changes });
