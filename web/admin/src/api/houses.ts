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
