import { ApiError, api } from '../../api/client';

/** 家庭账本接口（backend/app/routers/ledger.py，D-131）。账本按户共享，同户成员看同一本。 */

export const BASE = '/s/ledger';
/** 识别、生成建议要十几秒，比默认的 20 秒超时放宽 */
const SLOW = () => AbortSignal.timeout(90_000);

export type Kind = 'expense' | 'income';

export interface Meta {
  kinds: Record<Kind, string>;
  expense_categories: Record<string, string>;
  income_categories: Record<string, string>;
  sources: Record<string, string>;
  limits: { amount_max_fen: number; merchant: number; note: number; import_kb: number; advice_min: number };
}

export interface Entry {
  id: number;
  kind: Kind;
  amount_fen: number;
  category: string;
  category_name: string;
  merchant: string;
  note: string;
  spent_on: string;
  source: 'manual' | 'receipt' | 'import';
  source_name: string;
  meal_linked?: boolean;
  /** 谁记的（同户成员的名字） */
  by: string;
}

export interface EntryIn {
  kind: Kind;
  amount_fen: number;
  category: string;
  spent_on: string;
  merchant: string;
  note: string;
  receipt_id?: number;
}

export interface Month {
  month: string;
  last_month: string;
  income_fen: number;
  expense_fen: number;
  balance_fen: number;
  count: number;
  expense_count: number;
  last_expense_fen: number;
  /** 支出比上月多百分之几（负数是少了）；上月没记是 null */
  change_percent: number | null;
  categories: { category: string; name: string; fen: number; percent: number; last_fen: number }[];
}

export interface Advice {
  month: string;
  tips: { title: string; detail: string }[];
  entries: number;
  created_at: string;
  label: string;
}

export interface Receipt {
  id: number;
  result: {
    readable: boolean;
    merchant: string;
    amount_fen: number | null;
    spent_on: string | null;
    category: string;
    items: string[];
  };
  entry_id: number | null;
  label: string;
  tip: string;
}

export interface ImportResult {
  source: 'wechat' | 'alipay' | 'csv';
  total: number;
  added: number;
  skipped: number;
  failed: number;
  problems: { line: number; reason: string }[];
}

const m = (month?: string) => (month ? `?month=${month}` : '');

export const getMeta = () => api<Meta>('/api/ledger/meta');
export const getMonth = (month?: string) => api<Month>(`/api/ledger/month${m(month)}`);
export const getEntries = (month?: string) => api<Entry[]>(`/api/ledger/entries${m(month)}`);
export const getEntry = (id: string) => api<Entry>(`/api/ledger/entries/${id}`);
export const addEntry = (body: EntryIn) => api<Entry>('/api/ledger/entries', { method: 'POST', json: body });
export const updateEntry = (id: string, body: EntryIn) =>
  api<Entry>(`/api/ledger/entries/${id}`, { method: 'PUT', json: body });
export const deleteEntry = (id: string) => api<void>(`/api/ledger/entries/${id}`, { method: 'DELETE' });
export const getAdvice = (month: string) => api<{ advice: Advice | null }>(`/api/ledger/advice${m(month)}`);
export const makeAdvice = (month: string) =>
  api<{ advice: Advice }>(`/api/ledger/advice${m(month)}`, { method: 'POST', signal: SLOW() });
export const scanReceipt = (fileId: number, signal?: AbortSignal) =>
  api<Receipt>('/api/ledger/receipts', { method: 'POST', json: { file_id: fileId }, signal: signal ?? SLOW() });

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张小票照片：申请直传表单 → 浏览器直传对象存储，返回文件编号，识别时带上。 */
export async function uploadPhoto(blob: Blob, signal?: AbortSignal): Promise<number> {
  const form = await api<UploadForm>('/api/ledger/uploads', {
    method: 'POST',
    signal,
    json: { filename: 'receipt.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'receipt.jpg');
  const sent = await fetch(form.url, { method: 'POST', body, signal }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片上传失败，请重试或手动记一笔');
  return form.id;
}

/** 导入账单 CSV：文件直接交给中台（几百 KB），api() 只发 JSON，这里用 FormData。 */
export async function importCsv(file: File): Promise<ImportResult> {
  const body = new FormData();
  body.append('file', file, file.name);
  return api<ImportResult>('/api/ledger/import', { method: 'POST', body, signal: SLOW() });
}

/** 分 → 「1,234.5」 */
export function yuan(fen: number) {
  const v = fen / 100;
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** 2026-11 → 2026年11月 */
export function monthText(month: string) {
  const [y, mo] = month.split('-').map(Number);
  return `${y}年${mo}月`;
}

export function shiftMonth(month: string, step: number) {
  const [y, mo] = month.split('-').map(Number);
  const d = new Date(y, mo - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 北京时间的今天 2026-11-12、这个月 2026-11 */
export function today() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 2026-11-12 → 11月12日 周四 */
export function dayText(day: string) {
  const [y, mo, d] = day.split('-').map(Number);
  const w = '日一二三四五六'[new Date(y, mo - 1, d).getDay()];
  return `${mo}月${d}日 周${w}`;
}
