// 房屋与居民档案（B）

export interface Resident {
  id: number;
  name: string;
  phone: string;
  relation: string;
  activated: boolean;
  house_id: number;
  house: string;
}

export interface House {
  id: number;
  building: string;
  unit: string;
  room: string;
  area: number;
  label: string;
  residents: Resident[];
}

export interface HousePage {
  buildings: string[];
  units: string[];
  /** 以下三个统计按筛选后的全部房屋算，不只算当前页 */
  total: number;
  residents: number;
  activated: number;
  page: number;
  size: number;
  items: House[];
}

/** 建单、登记老人时选房屋用：GET /api/houses/options */
export interface HouseOption {
  id: number;
  label: string;
  residents: { id: number; name: string; relation: string }[];
}

/** 房屋居民导入（B2-12～B2-15）：预览和结果里的一行 */
export interface ImportRow {
  /** 在表格里的行号（表头是第 1 行） */
  line: number;
  building: string;
  unit: string;
  room: string;
  area: number | null;
  name: string;
  phone: string;
  relation: string;
  /** add 导入 / skip 跳过（已登记或重复）/ error 有错不导入 */
  status: 'add' | 'skip' | 'error';
  /** 这一行会新建房屋 */
  new_house: boolean;
  errors: string[];
  notes: string[];
}

export interface ImportCounts {
  file: string;
  total: number;
  houses: number;
  residents: number;
  skipped: number;
  errors: number;
}

/** POST /api/houses/import/preview：不写库；确认导入时把 digest 一起交回 */
export interface ImportPreview extends ImportCounts {
  digest: string;
  rows: ImportRow[];
}

/** POST /api/houses/import：rows 只含没导入的行（跳过、有错） */
export interface ImportResult extends ImportCounts {
  rows: ImportRow[];
}
