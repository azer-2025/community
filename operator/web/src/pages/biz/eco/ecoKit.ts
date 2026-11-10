/** 智能体生态三页共用的类型（/api/eco/*） */
import type { Ev } from '../live';

export interface EcoOptions {
  dev_kinds: Record<string, string>;
  dev_stages: Record<string, string>;
  credit_min: number;
  violations: Record<string, { name: string; points: number }>;
  violation_months: number;
  levels: Record<string, string>;
  level_rule: Record<string, [number, number]>;
  level_l3_credit: number;
  unfreeze_roles: string[];
  listing_status: Record<string, string>;
  listing_stages: Record<string, string>;
  categories: string[];
  roles: Record<string, string>;
  perms: Record<string, string>;
  category_perms: Record<string, string[]>;
  pricing_kinds: Record<string, string>;
  checks: Record<string, string>;
  eval_pass: number;
  eval_fail: number;
  gray: { max: number; days: number; min_calls: number; max_bad: number };
  models: Record<string, string>;
  classes: Record<string, string>;
  rule_status: Record<string, string>;
  rule_stages: string[];
  rule_notice_days: number;
  parties: Record<string, string>;
  dev_range: [number, number];
  communities: { id: number; name: string; on: boolean }[];
  period: string;
  last_period: string;
  listing_tokens: { in: number; out: number };
}

export interface DevRow {
  id: number;
  code: string;
  name: string;
  kind: string;
  contact: string;
  phone: string;
  cert_no: string;
  cert_problem: string;
  stage: string;
  rejected: boolean;
  opinion: string;
  frozen: boolean;
  freeze_reason: string;
  handler: string;
  registered_at: string;
  signed_at: string | null;
  credit: number;
  level: string;
  live: number;
  listings: number;
  calls_30d: number;
  submit_block: string;
  violations: number;
  income?: number;
}

export interface DevDetail extends DevRow {
  listing_rows: { id: number; no: string; name: string; status: string; version: string; paused: boolean }[];
  violation_rows: { kind: string; name: string; points: number; note: string; actor: string; at: string }[];
  bills: { id: number; no: string; period: string; amount: number; gross: number; status: string }[];
  account: { id: number; no: string } | null;
  tokens: { period: string; amount: number; billed: boolean; settlement: string | null }[];
  events: Ev[];
}

export interface Check {
  key: string;
  result: 'pass' | 'warn' | 'fail';
  note: string;
}

export interface GrayEval {
  days: number;
  calls: number;
  bad: number;
  rate: number | null;
  checks: { name: string; value: string; ok: boolean }[];
  ok: boolean;
}

export interface ListingRow {
  id: number;
  no: string;
  name: string;
  developer_id: number;
  developer: string;
  dev_frozen: boolean;
  category: string;
  version: string;
  roles: string[];
  pricing: string;
  price: number;
  pricing_text: string;
  revenue_class: string | null;
  perms: string[];
  model: string;
  eval_score: number;
  checks: Check[];
  status: string;
  stopped_at: string;
  opinion: string;
  paused: boolean;
  gray_communities: string[];
  serving: number;
  handler: string;
  submitted_at: string;
  gray_at: string | null;
  live_at: string | null;
  gray: GrayEval;
  calls_30d?: number;
}

export interface ListingDetail extends ListingRow {
  prompt: string;
  samples: { q: string; a: string }[];
  allowed: string[];
  daily: { day: string; calls: number; bad: number; revenue: number }[];
  events: Ev[];
}

export interface RuleRow {
  id: number;
  cls: string;
  version: number;
  split: Record<string, number>;
  tier_over: number;
  tier_plus: number;
  status: string;
  effective_from: string;
  note: string;
  opinion: string;
  created_by: string;
  created_at: string;
  notice_at: string | null;
  text: string;
}
