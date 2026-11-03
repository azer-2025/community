export type Role = 'admin' | 'manager' | 'supervisor' | 'duty' | 'cs';

export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  role_name: string;
}

export interface Meta {
  roles: Record<Role, string>;
  skills: string[];
  categories: string[];
  category_skill: Record<string, string>;
  urgency: Record<string, string>;
  urgency_limit_minutes: Record<string, number>;
  accept_timeout_minutes: number;
  ticket_status: Record<string, string>;
  ticket_transitions: Record<string, string[]>;
  alert_kind: Record<string, string>;
  alert_status: Record<string, string>;
  alert_outcomes: string[];
}

export interface Ticket {
  id: number;
  no: string;
  title: string;
  category: string;
  urgency: 'normal' | 'urgent' | 'critical';
  status: string;
  source: 'ai' | 'manual' | 'alarm';
  house: string;
  house_id: number;
  resident: string;
  resident_phone: string;
  worker: string;
  worker_id: number | null;
  created_at: string;
  assigned_at: string | null;
  due_at: string;
  finished_at: string | null;
  overdue: boolean;
  due_soon: boolean;
  rating: number | null;
  description?: string;
  comment?: string;
  events?: { at: string; actor: string; action: string; note: string; photos: string[] }[];
}

export interface Worker {
  id: number;
  name: string;
  phone: string;
  skills: string[];
  area: string;
  shift_days: string;
  on_duty: boolean;
  open_tickets: number;
}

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

export interface Notice {
  id: number;
  kind: 'notice' | 'activity';
  title: string;
  body: string;
  place: string;
  start_at: string | null;
  end_at: string | null;
  capacity: number;
  published: boolean;
  created_at: string;
  signup_count: number;
  signups?: { name: string; phone: string; house: string; at: string }[];
}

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

export interface Alert {
  id: number;
  kind: 'sos' | 'no_checkin';
  status: string;
  created_at: string;
  handled_at: string | null;
  handled_by: string;
  outcome: string;
  note: string;
  ticket_id: number | null;
  elder: Elder;
  events: { at: string; text: string }[];
}

export interface Handoff {
  id: number;
  status: 'waiting' | 'active' | 'closed';
  reason: string;
  created_at: string;
  closed_at: string | null;
  staff: string;
  resident: Resident;
  last_message: string;
  last_at: string | null;
  messages?: { id: number; sender: 'resident' | 'ai' | 'staff' | 'system'; text: string; at: string }[];
}
