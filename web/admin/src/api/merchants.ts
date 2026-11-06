// 商户入驻审核（B2-34）：/api/merchants
export type MerchantStatus = 'pending' | 'approved' | 'rejected' | 'disabled';
export type ReviewAction = 'approve' | 'reject' | 'disable' | 'enable';

export interface MerchantMeta {
  status: Record<MerchantStatus, string>;
  review: Record<ReviewAction, { name: string; from: MerchantStatus[]; reason: boolean }>;
  roles: Record<string, string>;
  categories: string[];
  reason_max: number;
}

export interface MerchantBrief {
  id: number;
  name: string;
  credit_code: string;
  category: string;
  contact_name: string;
  contact_phone: string;
  status: MerchantStatus;
  status_name: string;
  stores: number;
  created_at: string;
  reviewed_at: string | null;
}

export interface MerchantPage {
  total: number;
  counts: Record<MerchantStatus, number>;
  page: number;
  size: number;
  items: MerchantBrief[];
}

export interface MerchantDetail extends MerchantBrief {
  reject_reason: string;
  reviewer: string | null;
  license_url: string | null;
  store_list: { id: number; name: string; address: string; phone: string; hours: string; is_open: boolean }[];
  users: {
    id: number;
    name: string;
    phone: string;
    role: string;
    role_name: string;
    store: string | null;
    active: boolean;
    last_login_at: string | null;
  }[];
}
