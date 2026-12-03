import { api } from '../../api/client';

const API = '/api/vault/emergency/unlock';

export interface AlertEmergencyGrant {
  active: true;
  alert_id: number;
  token: string;
  url: string;
  expires_at: string;
  remaining_seconds: number;
}

export async function queryAlertEmergencyGrant(alertId: number): Promise<AlertEmergencyGrant | null> {
  const result = await api<AlertEmergencyGrant | { active: false }>(`${API}?alert_id=${alertId}`, {
    cache: 'no-store',
  });
  return result.active ? result : null;
}

export function enableAlertEmergencyGrant(alertId: number): Promise<AlertEmergencyGrant> {
  return api<AlertEmergencyGrant>(API, { method: 'POST', json: { alert_id: alertId }, cache: 'no-store' });
}

export function revokeAlertEmergencyGrant(alertId: number): Promise<void> {
  return api<void>(`${API}?alert_id=${alertId}`, { method: 'DELETE', cache: 'no-store' });
}
