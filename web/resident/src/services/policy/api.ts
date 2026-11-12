/**
 * 惠民政策助手的接口（backend/app/routers/policy.py 的 /api/policy/...，D-231）。
 * 画像授权（B3-44）、为我推荐（B3-46）、政策详情与材料清单（B4-38）、协助填表（B4-39）、我的申请（B5-44）。
 */
import { ApiError, api, tokenStore } from '../../api/client';

export type Result = '符合' | '可能符合' | '缺信息' | '不符合' | '请自己确认';
export type RowResult = '满足' | '不满足' | '缺信息';

export interface MatchRow {
  field: string;
  text: string;
  note: string;
  group_no: string;
  result: RowResult;
  mine: string;
}

export interface Match {
  result: Result;
  reason: string;
  missing: string[];
  rows: MatchRow[];
  satisfied: number;
}

export interface Brief {
  code: string;
  name: string;
  topic: string;
  summary: string;
  region: string;
  amount: number | null;
  payout: string;
  effective_to: string | null;
  apply_to: string | null;
  status: string;
  match: Match;
}

export interface Material {
  name: string;
  copies: string;
  note: string;
  needed_when: string;
  need: '要' | '不要' | '看情况';
  why: string;
}

export interface Application {
  id: number;
  code: string;
  name: string;
  policy_status: string;
  status: string;
  note: string;
  ready: string[];
  materials: number;
  remind_on: string | null;
  reminded: boolean;
  time_limit: string;
  created_at: string;
  updated_at: string;
}

export interface Detail extends Brief {
  eligibility: string;
  exclusive: string;
  benefit: string;
  time_limit: string;
  effective_from: string;
  apply_from: string | null;
  issuer: string;
  doc_no: string;
  url: string;
  compiled_on: string;
  review: string;
  channels: { mode: string; name: string; address: string; phone: string }[];
  materials: Material[];
  form: string | null;
  link: { result: string; checked_at: string } | null;
  application: Application | null;
}

export interface FieldDef {
  name: string;
  use: string;
  kind: '生日' | '数字' | '单选' | '多选' | '档案';
  options: string[];
}

export interface Meta {
  fields: FieldDef[];
  none: string;
  results: Record<Result, string>;
  application_status: string[];
  application_done: string[];
}

export interface Profile {
  items: { field: string; granted: boolean; value: string; granted_at: string | null }[];
  hints: Record<string, string>;
}

export interface Recommend {
  authorized: number;
  groups: Record<'符合' | '可能符合' | '缺信息' | '请自己确认', Brief[]>;
  not_matched: number;
  top_missing: string[];
}

export interface FormCell {
  label: string;
  value: string;
  source: 'profile' | 'extra' | 'blank';
}

export interface FormPreview {
  form: string;
  note: string;
  rows: FormCell[][];
}

export const BASE = '/s/policy';

export const getMeta = () => api<Meta>('/api/policy/meta');
export const getProfile = () => api<Profile>('/api/policy/profile');
export const putProfile = (values: Record<string, string>) =>
  api<Profile>('/api/policy/profile', { method: 'PUT', json: { values } });
export const putField = (field: string, value: string) =>
  api<Profile>(`/api/policy/profile/${encodeURIComponent(field)}`, { method: 'PUT', json: { value } });
export const revokeField = (field: string) =>
  api<Profile>(`/api/policy/profile/${encodeURIComponent(field)}`, { method: 'DELETE' });
export const getRecommend = () => api<Recommend>('/api/policy/recommend');
export const getAll = () => api<{ items: Brief[]; topics: string[] }>('/api/policy/all');
export const getDetail = (code: string, proxy: boolean) =>
  api<Detail>(`/api/policy/p/${code}${proxy ? '?proxy=1' : ''}`);
export const getForm = (code: string) => api<FormPreview>(`/api/policy/p/${code}/form`);
export const getApplications = () => api<{ items: Application[] }>('/api/policy/applications');
export const putApplication = (
  code: string,
  body: { status: string; note?: string; ready?: string[]; remind_on?: string },
) => api<Application>(`/api/policy/applications/${code}`, { method: 'PUT', json: body });
export const deleteApplication = (code: string) => api(`/api/policy/applications/${code}`, { method: 'DELETE' });

/**
 * 生成申请表（.docx）并下载。api() 只认 JSON，这里单独 fetch 拿文件；出错照样给一句中文。
 * 身份证号、银行卡号只随这一次请求发出，后端不保存。
 */
export async function downloadForm(code: string, extra: Record<string, string>): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`/api/policy/p/${code}/form`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenStore.get()}` },
      body: JSON.stringify(extra),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError(0, '网络连不上，请检查网络后再试');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new ApiError(res.status, typeof data.detail === 'string' ? data.detail : '申请表没生成出来，请稍后再试');
  }
  const blob = await res.blob();
  const header = res.headers.get('Content-Disposition') ?? '';
  const name = decodeURIComponent(header.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? `${code}.docx`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** 金额：1.5 万、3,600 */
export const wan = (n: number) => (n >= 10000 ? `${+(n / 10000).toFixed(1)} 万` : n.toLocaleString());
const PER: Record<string, string> = { 按月: '/月', 按年: '/年', 一次性: ' 一次性' };
const WAY: Record<string, string> = {
  报销: '可报销',
  减免: '可减免',
  按月: '按月发',
  按年: '每年发',
  一次性: '一次性',
};

/** 卡片上的金额：表里填的是能写成一个数时的上限，所以一律写「最高」 */
export function moneyText(p: Pick<Brief, 'amount' | 'payout'>): string {
  if (p.amount) return `最高 ${wan(p.amount)} 元${PER[p.payout] ?? ''}`;
  return WAY[p.payout] ?? '看详情';
}

export const RESULT_TONE: Record<Result, 'green' | 'orange' | 'blue' | 'gray' | 'red'> = {
  符合: 'green',
  可能符合: 'blue',
  缺信息: 'orange',
  不符合: 'gray',
  请自己确认: 'gray',
};

export const STATUS_TONE: Record<string, 'green' | 'orange' | 'blue' | 'gray' | 'red'> = {
  准备材料: 'gray',
  已提交: 'blue',
  审核中: 'orange',
  已通过: 'green',
  未通过: 'red',
};

/** 2026-11-25 → 11 月 25 日 */
export const dayText = (d: string) => {
  const [, m, dd] = d.split('-').map(Number);
  return `${m} 月 ${dd} 日`;
};
