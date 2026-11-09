// 商户端账号与入驻：/api/merchant（routers/merchant.py）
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
  user: { id: number; name: string; phone: string; role: Role; role_name: string };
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
