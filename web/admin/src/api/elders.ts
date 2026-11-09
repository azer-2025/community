// 老人档案与授权（B）
import type { Alert } from './alerts';

export interface Contact {
  id?: number;
  name: string;
  phone: string;
  relation: string;
  priority?: number;
}

export interface Elder {
  id: number;
  name: string;
  age: number;
  phone: string;
  lives_alone: boolean;
  house: string;
  house_id: number;
  /** 老人自己在居民档案里是哪一位（D-208），不在台账里为 null */
  resident_id: number | null;
  device_id: string;
  checkin_time: string;
  last_checkin: string | null;
  consent_at: string | null;
  health_consent: boolean;
  health_note: string;
  contacts: Contact[];
  checked_in_today?: boolean;
  alerts?: Alert[];
}
