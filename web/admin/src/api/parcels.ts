// 快递驿站：入库（B2-61）

export interface ParcelMeta {
  carriers: string[];
  /** 运单号开头 → 快递公司，入库时自动带出 */
  carrier_prefix: Record<string, string>;
  status: Record<string, string>;
  tracking_no: { min: number; max: number };
  phone_tail_digits: number;
  pickup_code_max: number;
}

/** 手机尾号对上的一户；residents 是打了码的姓名（李**） */
export interface HouseMatch {
  house_id: number;
  house: string;
  residents: string[];
}

export interface Parcel {
  id: number;
  tracking_no: string;
  carrier: string;
  phone_tail: string;
  /** 关联的住户，没对上为空串 */
  house: string;
  pickup_code: string;
  status: 'waiting' | 'picked' | 'returned' | 'exception';
  status_name: string;
  source: 'manual' | 'import';
  in_at: string;
  out_at: string | null;
}

export interface ParcelDay {
  day: string;
  total: number;
  /** 这一天入库里还没取的件数 */
  waiting: number;
  items: Parcel[];
}
