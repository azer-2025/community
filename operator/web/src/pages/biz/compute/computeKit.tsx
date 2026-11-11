/** 算力利用率、闲时出租两页共用的类型和小工具。状态名、环节、阈值都从 /api/compute/options 拿。 */
import type { Tone } from '../kit';

export interface ComputeOptions {
  status: Record<string, string>;
  stages: Record<string, string>;
  stage_of: Record<string, string>;
  cancelable: string[];
  task_kinds: string[];
  tenant_kinds: string[];
  gpus: Record<string, { capacity: number; floor: number }>;
  node_kinds: Record<string, string>;
  workloads: Record<string, string>;
  night: { from: number; to: number };
  max_nights: number;
  max_ahead: number;
  reserve_min: Record<string, number>;
  headroom: number;
  preempt_comp: number;
  accept_hours: number;
  hold_hours: number;
  auto_match_min: number;
  max_rework: number;
  low_util: number;
  idle_util: number;
  fill_cap: number;
  edge_owner: string;
  edge_model: string;
  today: string;
}

export interface NodeRow {
  id: number;
  code: string;
  name: string;
  kind: 'gpu' | 'edge';
  zone: string;
  place: string;
  community: string | null;
  device_sn: string;
  model: string;
  owner: string;
  gpu: string;
  cards: number;
  floor: number;
  rentable: boolean;
  window: { start: number; hours: number; text: string; cards: number } | null;
}

export interface Rental {
  id: number;
  no: string;
  tenant: string;
  tenant_kind: string;
  task: string;
  kind: string;
  gpu: string;
  cards: number;
  hours: number;
  price: number;
  start_date: string;
  nights: string[];
  rework_nights: string[];
  status: string;
  stage: string;
  node: {
    id: number;
    name: string;
    code: string;
    kind: 'gpu' | 'edge';
    device_sn: string;
    owner: string;
    floor: number;
  } | null;
  window: string | null;
  first_start: string;
  planned: number;
  planned_amount: number;
  done_nights: number;
  card_hours: number;
  lost: number;
  comp: number;
  amount: number;
  period: string | null;
  settlement: { id: number; no: string; status: string } | null;
  created_at: string;
  match_tried_at: string | null;
  matched_at: string | null;
  hold_until: string | null;
  locked_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  accept_until: string | null;
  accepted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
}

export const RENTAL_TONE: Record<string, Tone> = {
  list: 'soft',
  match: 'solid',
  lock: 'solid',
  run: 'warn',
  accept: 'warn',
  billing: 'ok',
  settled: 'ok',
  cancel: 'dim',
};

export const pctText = (v: number) => `${Math.round(v * 100)}%`;

/** 相对当天 0 点的小时（可以是负的）→ 「22:00」 */
export const hourText = (k: number) => `${String(((k % 24) + 24) % 24).padStart(2, '0')}:00`;
