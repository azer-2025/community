import { ApiError, api } from '../../api/client';

const API = '/api/vault';
const PREVIEW_KEY = 'hys-vault-preview-v1';

export interface AlertEmergencyGrant {
  active: boolean;
  alert_id: number;
  token: string;
  url: string;
  expires_at: string;
  remaining_seconds: number;
}

interface PreviewToken {
  token: string;
  alertId: number;
  alertKindName: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  closedReason: string | null;
  viewedCount: number;
}

interface PreviewStore {
  tokens?: PreviewToken[];
  receipts?: {
    alert_id: number;
    destroyed_at: string | null;
    destroy_reason: string;
  }[];
  [key: string]: unknown;
}

function isUnmounted(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    ((err.status === 404 && (err.message === '接口不存在' || err.message === 'Not Found')) || err.status === 405)
  );
}

function readStore(): PreviewStore {
  try {
    const raw = sessionStorage.getItem(PREVIEW_KEY);
    if (raw) return JSON.parse(raw) as PreviewStore;
  } catch {
    // ignore
  }
  return {};
}

function writeStore(s: PreviewStore) {
  try {
    sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

export function markAlertEmergencyClosed(alertId: number, reason = '关联呼救告警已结案，应急摘要自动销毁') {
  const s = readStore();
  if (!Array.isArray(s.tokens)) return;
  const nowIso = new Date().toISOString();
  let changed = false;
  for (const t of s.tokens) {
    if (t.alertId === alertId && !t.revokedAt) {
      t.revokedAt = nowIso;
      t.closedReason = reason;
      changed = true;
    }
  }
  if (changed && Array.isArray(s.receipts)) {
    for (const r of s.receipts) {
      if (r.alert_id === alertId && !r.destroyed_at) {
        r.destroyed_at = nowIso;
        r.destroy_reason = reason;
      }
    }
  }
  if (changed) writeStore(s);
}

export async function queryAlertEmergencyGrant(alertId: number): Promise<AlertEmergencyGrant | null> {
  try {
    const raw = await api<Record<string, unknown>>(`${API}/emergency/unlock?alert_id=${alertId}`, {
      cache: 'no-store',
    });
    if (!raw || raw.active === false) return null;
    const token = String(raw.token ?? '');
    const expiresAt = String(raw.expires_at ?? '');
    const rem =
      typeof raw.remaining_seconds === 'number'
        ? raw.remaining_seconds
        : Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    if (rem <= 0) return null;
    return {
      active: true,
      alert_id: alertId,
      token,
      url: String(raw.url ?? `/s/vault/emergency/${token}`),
      expires_at: expiresAt,
      remaining_seconds: rem,
    };
  } catch (err) {
    if (isUnmounted(err) || (err instanceof ApiError && err.status === 404)) {
      const s = readStore();
      const hit = (s.tokens ?? []).find((t) => t.alertId === alertId && !t.revokedAt);
      if (!hit) return null;
      const rem = Math.max(0, Math.floor((Date.parse(hit.expiresAt) - Date.now()) / 1000));
      if (rem <= 0) return null;
      return {
        active: true,
        alert_id: alertId,
        token: hit.token,
        url: `/s/vault/emergency/${hit.token}`,
        expires_at: hit.expiresAt,
        remaining_seconds: rem,
      };
    }
    return null;
  }
}

export async function enableAlertEmergencyGrant(alertId: number, alertKindName: string): Promise<AlertEmergencyGrant> {
  try {
    const raw = await api<Record<string, unknown>>(`${API}/emergency/unlock`, {
      method: 'POST',
      json: { alert_id: alertId },
    });
    const token = String(raw.token ?? '');
    const expiresAt = String(raw.expires_at ?? new Date(Date.now() + 7200_000).toISOString());
    const rem =
      typeof raw.remaining_seconds === 'number'
        ? raw.remaining_seconds
        : Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    return {
      active: true,
      alert_id: alertId,
      token,
      url: String(raw.url ?? `/s/vault/emergency/${token}`),
      expires_at: expiresAt,
      remaining_seconds: rem,
    };
  } catch (err) {
    if (isUnmounted(err)) {
      const s = readStore();
      const tokens = Array.isArray(s.tokens) ? s.tokens : [];
      const existing = tokens.find((t) => t.alertId === alertId && !t.revokedAt);
      const now = Date.now();
      const expiresAt = existing?.expiresAt ?? new Date(now + 7200_000).toISOString();
      const token =
        existing?.token ??
        Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (!existing) {
        tokens.push({
          token,
          alertId,
          alertKindName,
          createdAt: new Date(now).toISOString(),
          expiresAt,
          revokedAt: null,
          closedReason: null,
          viewedCount: 0,
        });
        s.tokens = tokens;
        writeStore(s);
      }
      return {
        active: true,
        alert_id: alertId,
        token,
        url: `/s/vault/emergency/${token}`,
        expires_at: expiresAt,
        remaining_seconds: Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000)),
      };
    }
    throw err;
  }
}

export async function revokeAlertEmergencyGrant(alertId: number): Promise<void> {
  try {
    await api<void>(`${API}/emergency/unlock?alert_id=${alertId}`, { method: 'DELETE' });
  } catch (err) {
    if (isUnmounted(err)) {
      markAlertEmergencyClosed(alertId, '家属主动提前收回现场急救查看权限');
      return;
    }
    throw err;
  }
}
