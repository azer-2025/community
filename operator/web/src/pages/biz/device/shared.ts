/**
 * 设备与资产四页共用的接口类型（/api/devices/*）。状态名、环节、时限、口径都从 /options 拿，页面不写死。
 */
import type { Ev } from '../live';

export interface DeviceType {
  name: string;
  model: string;
  prefix: string;
  years: number;
  mount: 'public' | 'household' | 'either';
  fee: number;
  battery?: boolean;
  trigger?: boolean;
}

export interface DeviceOptions {
  types: Record<string, DeviceType>;
  owners: Record<string, { name: string; kind: string }>;
  device_status: Record<string, string>;
  device_stages: string[];
  heartbeat_min: number;
  batch_max: number;
  warranty_soon_days: number;
  binding_status: Record<string, string>;
  binding_stages: string[];
  binding_stage_names: Record<string, string>;
  binding_check_min: number;
  relations: Record<string, string>;
  living: Record<string, string>;
  elder_living: string[];
  elder_age: number;
  household_limit: Record<string, number>;
  visit_days: number;
  visit_tries: number;
  alarm_kinds: Record<string, string>;
  alarm_status: Record<string, string>;
  alarm_stages: string[];
  alarm_levels: Record<string, string>;
  alarm_sources: Record<string, string>;
  alarm_limit: Record<string, { ack: number; arrive: number; recover: number }>;
  alarm_false_kinds: string[];
  alarm_false_repeat: [number, number];
  alarm_auto_close_h: number;
  alarm_close_kinds: Record<string, string>;
  handlers: Record<string, string>;
  asset_stages: Record<string, string>;
  asset_flow_status: Record<string, string>;
  asset_api: Record<string, string>;
  api_cases: string[];
  share_range: [number, number];
  fee_basis: string;
  bill_status: Record<string, string>;
  communities: { id: number; name: string }[];
  today: string;
}

export interface DeviceRow {
  id: number;
  sn: string;
  type: string;
  type_name: string;
  model: string;
  owner: string;
  owner_name: string;
  project_id: number | null;
  project_no: string | null;
  project_name: string | null;
  community_id: number | null;
  community: string | null;
  place: string;
  household: boolean;
  mount: string;
  status: string;
  installer: string;
  stock_at: string;
  out_at: string | null;
  installed_at: string | null;
  activated_at: string | null;
  used_at: string | null;
  scrapped_at: string | null;
  warranty_to: string;
  in_warranty: boolean;
  warranty_soon: boolean;
  alarm: { id: number; no: string; kind: string; status: string } | null;
  binding: { id: number; no: string; status: string; resident: string; house: string } | null;
}

export interface DeviceDetail extends DeviceRow {
  events: Ev[];
  alarms: { id: number; no: string; kind: string; status: string; at: string; close_kind: string }[];
  false_hint: string;
  projects: { id: number; no: string; name: string; communities: { id: number; name: string }[]; left: number }[];
}

export interface BindingRow {
  id: number;
  no: string;
  device_id: number;
  sn: string;
  type: string;
  type_name: string;
  device_status: string;
  place: string;
  community: string;
  resident_id: number;
  resident: string;
  phone: string;
  age: number | null;
  from_hub: boolean;
  house: string;
  relation: string;
  applicant: string;
  living: string;
  contact: string;
  status: string;
  reasons: string[];
  check_note: string;
  reviewer: string;
  review_note: string;
  created_at: string;
  check_due: string;
  checked_at: string | null;
  activated_at: string | null;
  visit_due: string | null;
  visit_late: boolean;
  visit_tries: number;
  visited_at: string | null;
  visit_note: string;
  ended_at: string | null;
  end_reason: string;
}

export interface AlarmRow {
  id: number;
  no: string;
  device_id: number;
  sn: string;
  type: string;
  type_name: string;
  community: string;
  place: string;
  kind: string;
  level: string;
  source: string;
  detail: string;
  repeats: number;
  status: string;
  at: string;
  ack_due: string;
  acked_at: string | null;
  handler: string;
  provider: string | null;
  work_no: string;
  dispatched_at: string | null;
  arrive_due: string | null;
  arrived_at: string | null;
  recover_due: string;
  recovered_at: string | null;
  recover_note: string;
  closed_at: string | null;
  close_kind: string;
  close_note: string;
  escalated: boolean;
  escalate_reason: string;
  ticket_id: number | null;
  ticket_no: string | null;
  ack_late: boolean;
  arrive_late: boolean;
  recover_late: boolean;
}

export interface ProjectRow {
  id: number;
  no: string;
  owner: string;
  owner_name: string;
  owner_kind: string;
  name: string;
  types: string[];
  type_names: string[];
  communities: number[];
  community_names: string[];
  planned: number;
  deployed: number;
  in_service: number;
  down: number;
  online: number | null;
  share: number;
  cycle: string;
  term_from: string;
  term_to: string;
  stage: string;
  flow: string;
  cases: string[];
  api: string;
  api_since: string | null;
  urged_at: string | null;
  signed_at: string;
  live_at: string | null;
  last: { bill_id: number; bill_no: string; period: string; status: string; amount: number } | null;
  statements: {
    period: string;
    bill_id: number;
    bill_no: string;
    status: string;
    amount: number;
    /** 这个项目在这期分润单里的行：每个收入来源各一行 */
    lines: { kind: string; name: string; amount: number; note: string }[];
  }[];
}
