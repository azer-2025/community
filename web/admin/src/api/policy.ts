// 政策库（B，B2-38～B2-41）。字段与 docs/policy.md 第 2～4 节一一对应，取值见 docs/rules/policy.md

export type PolicyStatus = '草稿' | '待核对' | '上架' | '下架';

export interface ConditionRow {
  /** 同一组号的几行是「或者」，空 = 和其他行「并且」 */
  group_no: string;
  field: string;
  op: string;
  value: string;
  note: string;
}

export interface MaterialRow {
  name: string;
  copies: string;
  note: string;
  needed_when: string;
}

export interface ChannelRow {
  mode: string;
  name: string;
  address: string;
  phone: string;
}

/** GET /api/policies 的一项 */
export interface PolicyBrief {
  id: number;
  code: string;
  name: string;
  audience: string;
  topic: string;
  summary: string;
  region: string;
  amount: number | null;
  payout: string;
  effective_to: string | null;
  expired: boolean;
  status: PolicyStatus;
  review: string;
  url: string;
  conditions: number;
  materials: number;
  channels: number;
  updated_at: string;
}

export interface PolicyPage {
  total: number;
  /** 按对象、主题、关键词筛选后各状态的条数 */
  counts: Record<PolicyStatus, number>;
  page: number;
  size: number;
  items: PolicyBrief[];
}

/** GET /api/policies/{id} */
export interface PolicyDetail extends PolicyBrief {
  eligibility: string;
  exclusive: string;
  benefit: string;
  time_limit: string;
  effective_from: string;
  apply_from: string | null;
  apply_to: string | null;
  issuer: string;
  doc_no: string;
  source: string;
  validity: string;
  compiled_by: string;
  compiled_on: string;
  condition_rows: ConditionRow[];
  material_rows: MaterialRow[];
  channel_rows: ChannelRow[];
}

/** POST / PUT /api/policies 的请求体；日期写 YYYY-MM-DD，空串表示不填 */
export interface PolicyInput {
  code: string;
  name: string;
  audience: string;
  topic: string;
  summary: string;
  eligibility: string;
  exclusive: string;
  benefit: string;
  amount: number | null;
  payout: string;
  time_limit: string;
  effective_from: string;
  effective_to: string;
  apply_from: string;
  apply_to: string;
  region: string;
  issuer: string;
  doc_no: string;
  source: string;
  url: string;
  validity: string;
  compiled_by: string;
  compiled_on: string;
  review: string;
  status: PolicyStatus;
  conditions: ConditionRow[];
  materials: MaterialRow[];
  channels: ChannelRow[];
}

export interface ConditionField {
  name: string;
  /** 数字 / 单选 / 多选 / 文字 */
  kind: string;
  ops: string[];
  /** 数字是单位；单选、多选是取值，用「、」分隔 */
  values: string;
  options: string[];
}

/** GET /api/policies/meta：录入页的下拉选项 */
export interface PolicyMeta {
  audiences: string[];
  topics: Record<string, string[]>;
  regions: string[];
  payouts: string[];
  sources: string[];
  channel_modes: string[];
  status_flow: Record<PolicyStatus, PolicyStatus[]>;
  ops: Record<string, string>;
  fields: Record<string, ConditionField[]>;
  import_max_mb: number;
}

export interface ImportProblem {
  /** 政策 / 条件 / 材料 / 渠道 */
  sheet: string;
  line: number;
  message: string;
}

export interface PolicyImportItem {
  code: string;
  line: number;
  name: string;
  audience: string;
  topic: string;
  status: string;
  /** new 新增 / replace 覆盖系统里同编号的 / error 有错不导入 */
  action: 'new' | 'replace' | 'error';
  conditions: number;
  materials: number;
  channels: number;
  problems: ImportProblem[];
  notes: string[];
}

interface PolicyImportCounts {
  file: string;
  total: number;
  new: number;
  replace: number;
  errors: number;
  /** 条件、材料、渠道里编号在政策表里找不到的行 */
  orphans: ImportProblem[];
}

/** POST /api/policies/import/preview */
export interface PolicyImportPreview extends PolicyImportCounts {
  digest: string;
  items: PolicyImportItem[];
}

/** POST /api/policies/import：items 只含有错没导入的 */
export interface PolicyImportResult extends PolicyImportCounts {
  items: PolicyImportItem[];
}

/** GET /api/policies/links/report：原文链接巡检（B3-48） */
export interface LinkReport {
  counts: Record<'正常' | '链接失效' | '无法自动检查' | '还没查', number>;
  every_days: number;
  items: {
    id: number;
    code: string;
    name: string;
    url: string;
    result: '正常' | '链接失效' | '无法自动检查' | '还没查';
    http_status: number | null;
    detail: string;
    checked_at: string | null;
    fail_streak: number;
    confirm: boolean;
  }[];
}
