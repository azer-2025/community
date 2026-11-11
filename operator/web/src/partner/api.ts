/**
 * 服务商端（/p/，D-216）的接口：令牌和运营后台分开存（hys-partner-token），只调 /api/partner/*。
 * 出错抛 PartnerError（页面上显示 message）；401 清掉令牌回登录页。
 */

const KEY = 'hys-partner-token';
export const partnerToken = {
  get: () => localStorage.getItem(KEY) ?? '',
  set: (t: string) => localStorage.setItem(KEY, t),
  clear: () => localStorage.removeItem(KEY),
};

export class PartnerError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function papi<T>(path: string, json?: unknown): Promise<T> {
  const headers = new Headers();
  const token = partnerToken.get();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (json !== undefined) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`/api/partner${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch {
    throw new PartnerError(0, '连不上平台，请检查网络');
  }
  if (res.status === 401 && token) {
    // 登录过期：清掉令牌，整页回到登录
    partnerToken.clear();
    window.location.assign('/p/');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = (data as { detail?: unknown }).detail;
    throw new PartnerError(res.status, typeof d === 'string' ? d : '填写的内容有误');
  }
  return data as T;
}

export interface Me {
  id: number;
  name: string;
  short: string;
  category: string;
  rating: number;
  stage: string;
  load: number;
  capacity: number;
  block: string;
  unread: number;
  tabs: Record<Tab, string>;
  counts: Partial<Record<Tab, number>>;
}
export type Tab = 'new' | 'doing' | 'done';
export type Act = 'accept' | 'reject' | 'arrive' | 'finish';

export interface POrder {
  no: string;
  service: string;
  category: string;
  resident: string;
  address: string;
  community: string;
  amount: number;
  minutes: number;
  status: string;
  status_text: string;
  appointment_at: string;
  deadline_at: string | null;
  overdue: boolean;
  urges: number;
  rating: number | null;
  comment: string;
  cancel_reason: string;
  from_app: boolean;
  created_at: string;
  dispatched_at: string | null;
  accepted_at: string | null;
  arrived_at: string | null;
  finished_at: string | null;
  actions: Act[];
}

export interface Notice {
  id: number;
  kind: string;
  title: string;
  body: string;
  order_no: string | null;
  sms: string;
  at: string;
  read: boolean;
}

export interface SplitRow {
  order_no: string;
  service: string;
  kind: string;
  kind_text: string;
  at: string;
  gross: number;
  pay: number;
  rate: number;
  provider_amount: number;
}
export interface Statement {
  period: string;
  periods: string[];
  count: number;
  total: { gross: number; pay: number; provider_amount: number };
  items: SplitRow[];
  bill: {
    no: string;
    status: string;
    status_text: string;
    amount: number;
    lines: { kind: string; amount: number; note: string }[];
  } | null;
}

export const money = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(n).toFixed(2).replace(/\.00$/, '')}`;
/** 北京时间「11/12 10:00」 */
export function hm(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 8 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
