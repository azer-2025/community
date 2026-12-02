import { ApiError } from '../../api/client';
import { type CareOutcomeCode, type CareVisit, normalizeVisit } from './careApi';

const DUTY_API = '/api/family-care/duty';
const DUTY_TOKEN_KEY = 'hys-elder-duty-token';
const DUTY_NAME_KEY = 'hys-elder-duty-name';
const ADMIN_TOKEN_KEY = 'hys-admin-token';
const OUTBOX_KEY = 'hys-family-care-duty-outbox';

export interface DutyVisitDetail extends CareVisit {
  house: string;
  elder: string;
  callback: string;
  explanations: string[];
  handoff: string;
}

export interface DutyOutboxItem {
  id: string;
  visitId: number;
  visitNo: string;
  state: 'assigned' | 'processing' | 'done';
  outcome?: CareOutcomeCode;
  handoff?: string;
  reported_at: string;
}

export const dutySession = {
  getToken(): string {
    try {
      return sessionStorage.getItem(DUTY_TOKEN_KEY) || localStorage.getItem(ADMIN_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  },
  getName(): string {
    try {
      return sessionStorage.getItem(DUTY_NAME_KEY) || '当班值班员';
    } catch {
      return '当班值班员';
    }
  },
  set(token: string, name: string) {
    try {
      sessionStorage.setItem(DUTY_TOKEN_KEY, token);
      sessionStorage.setItem(DUTY_NAME_KEY, name);
    } catch {
      // ignore storage errors
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(DUTY_TOKEN_KEY);
      sessionStorage.removeItem(DUTY_NAME_KEY);
      sessionStorage.removeItem(OUTBOX_KEY);
    } catch {
      // ignore storage errors
    }
  },
};

export const dutyOutbox = {
  list(): DutyOutboxItem[] {
    try {
      const raw = sessionStorage.getItem(OUTBOX_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as DutyOutboxItem[]) : [];
    } catch {
      return [];
    }
  },
  save(items: DutyOutboxItem[]) {
    try {
      if (items.length === 0) sessionStorage.removeItem(OUTBOX_KEY);
      else sessionStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
    } catch {
      // ignore storage errors
    }
  },
  enqueue(item: DutyOutboxItem): DutyOutboxItem[] {
    const cur = dutyOutbox.list().filter((x) => !(x.visitId === item.visitId && x.state === item.state));
    const next = [...cur, item];
    dutyOutbox.save(next);
    return next;
  },
};

async function dutyFetch<T>(
  path: string,
  opts: { method?: string; json?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const token = dutySession.getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.json !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
    signal: opts.signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    let body: { code?: string; message?: string; detail?: unknown } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // ignore non-json error
    }
    const msg = body.message || (typeof body.detail === 'string' ? body.detail : '') || `请求失败（${res.status}）`;
    throw new ApiError(res.status, body.code || `HTTP_${res.status}`, msg, body.detail);
  }
  return (await res.json()) as T;
}

export async function loginDutyStaff(username: string, password: string): Promise<{ token: string; name: string }> {
  const res = await dutyFetch<{
    token?: string;
    must_change_password?: boolean;
    user?: { name?: string; username?: string };
  }>('/api/auth/login', {
    method: 'POST',
    json: { username: username.trim(), password },
  });
  if (!res.token) {
    throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', '该值班账号需先在管理后台完成首次改密');
  }
  const name = res.user?.name || username.trim();
  dutySession.set(res.token, name);
  return { token: res.token, name };
}

export async function getDutyQueue(signal?: AbortSignal): Promise<CareVisit[]> {
  const rows = await dutyFetch<Record<string, unknown>[]>(DUTY_API, { signal });
  return rows.map(normalizeVisit);
}

export async function getDutyDetail(id: number, signal?: AbortSignal): Promise<DutyVisitDetail> {
  const raw = await dutyFetch<Record<string, unknown>>(`${DUTY_API}/visits/${id}`, { signal });
  const base = normalizeVisit(raw);
  return {
    ...base,
    house: String(raw.house ?? ''),
    elder: String(raw.elder ?? ''),
    callback: String(raw.callback ?? ''),
    explanations: Array.isArray(raw.explanations) ? raw.explanations.map(String) : [],
    handoff: String(raw.handoff ?? ''),
  };
}

export async function transitionDutyVisit(
  id: number,
  state: 'assigned' | 'processing' | 'done',
  outcome?: CareOutcomeCode,
  handoff?: string,
  reported_at?: string,
): Promise<CareVisit> {
  const payload: Record<string, unknown> = { state };
  if (outcome) payload.outcome = outcome;
  if (handoff) payload.handoff = handoff;
  if (reported_at) payload.reported_at = reported_at;
  const raw = await dutyFetch<Record<string, unknown>>(`${DUTY_API}/visits/${id}`, {
    method: 'PATCH',
    json: payload,
  });
  return normalizeVisit(raw);
}

export function isNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return err instanceof TypeError;
}
