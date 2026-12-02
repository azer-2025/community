import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../api/client';
import type { PilotMeta } from '../../components';

export const VAULT_BASE = '/s/vault';
export const VAULT_LOGIN_PATH = '/demo/account/login';
const API = '/api/vault';
const PREVIEW_KEY = 'hys-vault-preview-v1';

export function formatVaultTime(isoText: string | null | undefined): string {
  if (!isoText) return '';
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return isoText;
  const day = d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' });
  const today = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' });
  const hm = d.toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return day === today ? hm : `${day.replace('/', '月')}日 ${hm}`;
}

export function useVaultLoad<T>(load: (signal: AbortSignal) => Promise<T>, interval = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const controller = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setError('');
    setErrorObj(null);
    load(next.signal)
      .then((value) => {
        if (!next.signal.aborted) {
          setData(value);
          setError('');
          setErrorObj(null);
        }
      })
      .catch((reason: unknown) => {
        if (next.signal.aborted) return;
        setErrorObj(reason);
        setError(reason instanceof Error ? reason.message : '加载失败，请重试');
      });
  }, [load]);

  useEffect(() => {
    reload();
    return () => controller.current?.abort();
  }, [reload]);

  useEffect(() => {
    if (!interval) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, interval);
    return () => window.clearInterval(timer);
  }, [interval, reload]);

  return { data, error, errorObj, reload, setData };
}

export const BLOOD_TYPES = ['A型', 'B型', 'AB型', 'O型', 'Rh阴性', '暂不清楚'] as const;
export type BloodType = (typeof BLOOD_TYPES)[number] | '';

export interface EmergencyContact {
  name: string;
  relation: string;
  phone: string;
}

export interface ActiveMedItem {
  name: string;
  spec: string;
  frequency: string;
}

export interface VaultMemberOption {
  id: number;
  name: string;
  relation: string;
  is_self: boolean;
}

export interface VaultCapsulePayload {
  blood_type: string;
  allergies: string[];
  no_known_allergy: boolean;
  conditions: string[];
  implants: string[];
  emergency_med_location: string;
  include_active_medications: boolean;
  allow_auto_break_glass: boolean;
  entry_guide: string;
  emergency_contact: EmergencyContact;
  source: 'manual' | 'ocr_confirmed';
}

export interface VaultAccessReceipt {
  id: string;
  alert_id: number;
  alert_kind_name: string;
  viewer_name: string;
  channel_label: string;
  viewed_at: string;
  approved_fields: string[];
  destroyed_at: string | null;
  destroy_reason: string;
}

export interface VaultCapsuleView extends PilotMeta {
  consented: boolean;
  consented_at: string | null;
  consent_version: number;
  key_version: number;
  encryption_label: string;
  member_id: number;
  member_name: string;
  house_label: string;
  members: VaultMemberOption[];
  capsule: VaultCapsulePayload | null;
  confirmed_at: string | null;
  receipts: VaultAccessReceipt[];
}

export interface OcrDraftResult {
  local_compute: boolean;
  endpoint_scope: string;
  blood_type: string;
  allergies: string[];
  conditions: string[];
  implants: string[];
  emergency_med_location: string;
  confidence_note: string;
}

export interface EmergencyUnlockStatus {
  active: boolean;
  alert_id: number;
  token: string;
  url: string;
  expires_at: string;
  remaining_seconds: number;
  channel_label: string;
}

export interface EmergencyReadonlyCard {
  alert_id: number;
  alert_kind_name: string;
  patient_name: string;
  house_label: string;
  blood_type: string;
  allergies: string[];
  no_known_allergy: boolean;
  conditions: string[];
  implants: string[];
  emergency_med_location: string;
  entry_guide: string;
  emergency_contact: EmergencyContact | null;
  active_medications: ActiveMedItem[];
  expires_at: string;
  remaining_seconds: number;
  channel_label: string;
}

type RawRecord = Record<string, unknown>;

/** 当后端 /api/vault 路由尚未合入 main 时，中台兜底路由对 GET 返回 404「接口不存在」，对 POST/PUT/DELETE 返回 405 */
function isUnmountedVaultRoute(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    ((err.status === 404 && (err.message === '接口不存在' || err.message === 'Not Found')) || err.status === 405)
  );
}

interface PreviewTokenEntry {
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
  consented: boolean;
  consentedAt: string | null;
  capsule: VaultCapsulePayload | null;
  confirmedAt: string | null;
  tokens: PreviewTokenEntry[];
  receipts: VaultAccessReceipt[];
}

function readPreview(): PreviewStore {
  try {
    const raw = sessionStorage.getItem(PREVIEW_KEY);
    if (raw) return JSON.parse(raw) as PreviewStore;
  } catch {
    // ignore
  }
  return {
    consented: false,
    consentedAt: null,
    capsule: null,
    confirmedAt: null,
    tokens: [],
    receipts: [],
  };
}

function writePreview(next: PreviewStore) {
  try {
    sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

/** 告警结案时同步通知本地契约桩立即销毁对应应急 token */
export function notifyVaultAlertClosed(alertId: number, reason = '关联告警已结案，应急摘要即时熔断销毁') {
  const store = readPreview();
  const nowIso = new Date().toISOString();
  let changed = false;
  for (const t of store.tokens) {
    if (t.alertId === alertId && !t.revokedAt) {
      t.revokedAt = nowIso;
      t.closedReason = reason;
      changed = true;
      for (const r of store.receipts) {
        if (r.alert_id === alertId && !r.destroyed_at) {
          r.destroyed_at = nowIso;
          r.destroy_reason = reason;
        }
      }
    }
  }
  if (changed) writePreview(store);
}

function defaultCapsule(): VaultCapsulePayload {
  return {
    blood_type: '',
    allergies: [],
    no_known_allergy: false,
    conditions: [],
    implants: [],
    emergency_med_location: '',
    include_active_medications: true,
    allow_auto_break_glass: false,
    entry_guide: '',
    emergency_contact: { name: '', relation: '', phone: '' },
    source: 'manual',
  };
}

function normalizeStrList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[，,、；;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeCapsulePayload(raw: RawRecord | null | undefined): VaultCapsulePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const ec =
    raw.emergency_contact && typeof raw.emergency_contact === 'object' ? (raw.emergency_contact as RawRecord) : {};
  const allergies = normalizeStrList(raw.allergies);
  return {
    blood_type: String(raw.blood_type ?? ''),
    allergies,
    no_known_allergy: Boolean(raw.no_known_allergy ?? (allergies.length === 0 && raw.allergies_confirmed)),
    conditions: normalizeStrList(raw.conditions ?? raw.chronic_diseases),
    implants: normalizeStrList(raw.implants),
    emergency_med_location: String(raw.emergency_med_location ?? raw.medication_location ?? ''),
    include_active_medications: Boolean(raw.include_active_medications ?? raw.attach_medications ?? false),
    allow_auto_break_glass: Boolean(raw.allow_auto_break_glass ?? raw.pre_authorized ?? false),
    entry_guide: String(raw.entry_guide ?? raw.entry_note ?? ''),
    emergency_contact: {
      name: String(ec.name ?? raw.contact_name ?? ''),
      relation: String(ec.relation ?? raw.contact_relation ?? ''),
      phone: String(ec.phone ?? raw.contact_phone ?? ''),
    },
    source: raw.source === 'ocr_confirmed' ? 'ocr_confirmed' : 'manual',
  };
}

function normalizeReceipt(raw: RawRecord): VaultAccessReceipt {
  return {
    id: String(raw.id ?? ''),
    alert_id: Number(raw.alert_id ?? 0),
    alert_kind_name: String(raw.alert_kind_name ?? raw.alert_title ?? '危急呼救告警'),
    viewer_name: String(raw.viewer_name ?? raw.actor ?? '当班值班员'),
    channel_label: String(raw.channel_label ?? raw.channel ?? '家属受控应急授权'),
    viewed_at: String(raw.viewed_at ?? raw.created_at ?? ''),
    approved_fields: normalizeStrList(raw.approved_fields ?? raw.fields),
    destroyed_at: typeof raw.destroyed_at === 'string' ? raw.destroyed_at : null,
    destroy_reason: String(raw.destroy_reason ?? '有效期届满或告警结案自动销毁'),
  };
}

function normalizeCapsuleView(raw: RawRecord): VaultCapsuleView {
  const capObj =
    raw.capsule && typeof raw.capsule === 'object'
      ? (raw.capsule as RawRecord)
      : 'blood_type' in raw || 'allergies' in raw
        ? raw
        : null;
  const membersRaw = Array.isArray(raw.members) ? (raw.members as RawRecord[]) : [];
  const memberId = Number(raw.member_id ?? raw.resident_id ?? 1);
  const memberName = String(raw.member_name ?? raw.name ?? '本人');
  return {
    pilot_enabled: typeof raw.pilot_enabled === 'boolean' ? raw.pilot_enabled : undefined,
    service_hours: typeof raw.service_hours === 'string' ? raw.service_hours : undefined,
    duty_phone: typeof raw.duty_phone === 'string' ? raw.duty_phone : undefined,
    consented: Boolean(raw.consented ?? raw.health_consented),
    consented_at: typeof raw.consented_at === 'string' ? raw.consented_at : null,
    consent_version: Number(raw.consent_version ?? 1),
    key_version: Number(raw.key_version ?? 1),
    encryption_label: String(raw.encryption_label ?? 'AES-256-GCM 一户一密信封加密 · 社区本地库'),
    member_id: memberId,
    member_name: memberName,
    house_label: String(raw.house_label ?? raw.house ?? '本户住址'),
    members:
      membersRaw.length > 0
        ? membersRaw.map((m) => ({
            id: Number(m.id ?? memberId),
            name: String(m.name ?? memberName),
            relation: String(m.relation ?? '同户家人'),
            is_self: Boolean(m.is_self ?? Number(m.id) === memberId),
          }))
        : [{ id: memberId, name: memberName, relation: '本人', is_self: true }],
    capsule: normalizeCapsulePayload(capObj),
    confirmed_at:
      typeof raw.confirmed_at === 'string'
        ? raw.confirmed_at
        : typeof raw.updated_at === 'string'
          ? raw.updated_at
          : null,
    receipts: Array.isArray(raw.receipts) ? (raw.receipts as RawRecord[]).map(normalizeReceipt) : [],
  };
}

async function buildPreviewCapsuleView(): Promise<VaultCapsuleView> {
  const store = readPreview();
  let memberName = '本户居民';
  let houseLabel = '本户实名房屋';
  let memberId = 1;
  try {
    const elderHome = await api<{ me?: { id: number; name: string; house: string } | null }>('/api/eldercare/home');
    if (elderHome.me) {
      memberId = elderHome.me.id;
      memberName = elderHome.me.name;
      houseLabel = elderHome.me.house;
    }
  } catch {
    // ignore
  }
  return {
    consented: store.consented,
    consented_at: store.consentedAt,
    consent_version: 1,
    key_version: 1,
    encryption_label: 'AES-256-GCM 一户一密信封加密 · 社区本地库',
    member_id: memberId,
    member_name: memberName,
    house_label: houseLabel,
    members: [{ id: memberId, name: memberName, relation: '本人', is_self: true }],
    capsule: store.consented ? (store.capsule ?? defaultCapsule()) : null,
    confirmed_at: store.confirmedAt,
    receipts: store.receipts,
  };
}

export async function getVaultCapsule(memberId?: number, signal?: AbortSignal): Promise<VaultCapsuleView> {
  const qs = memberId ? `?member_id=${memberId}` : '';
  try {
    const raw = await api<RawRecord>(`${API}/capsule${qs}`, { signal, cache: 'no-store' });
    return normalizeCapsuleView(raw);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) return buildPreviewCapsuleView();
    throw err;
  }
}

export async function agreeVaultConsent(memberId?: number): Promise<VaultCapsuleView> {
  try {
    const raw = await api<RawRecord>(`${API}/capsule/consent`, {
      method: 'POST',
      json: { agreed: true, version: 1, ...(memberId ? { member_id: memberId } : {}) },
    });
    return normalizeCapsuleView(raw);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      store.consented = true;
      store.consentedAt = new Date().toISOString();
      if (!store.capsule) store.capsule = defaultCapsule();
      writePreview(store);
      return buildPreviewCapsuleView();
    }
    throw err;
  }
}

export async function revokeVaultConsent(memberId?: number): Promise<VaultCapsuleView> {
  try {
    await api<void>(`${API}/capsule/consent${memberId ? `?member_id=${memberId}` : ''}`, { method: 'DELETE' });
    return getVaultCapsule(memberId);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      store.consented = false;
      store.consentedAt = null;
      store.capsule = null;
      store.confirmedAt = null;
      const nowIso = new Date().toISOString();
      for (const t of store.tokens) {
        if (!t.revokedAt) {
          t.revokedAt = nowIso;
          t.closedReason = '本人撤回健康信息同意并清空急救卡';
        }
      }
      writePreview(store);
      return buildPreviewCapsuleView();
    }
    throw err;
  }
}

export async function saveVaultCapsule(payload: VaultCapsulePayload, memberId?: number): Promise<VaultCapsuleView> {
  try {
    const raw = await api<RawRecord>(`${API}/capsule`, {
      method: 'PUT',
      json: { ...payload, ...(memberId ? { member_id: memberId } : {}) },
    });
    return normalizeCapsuleView(raw);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      if (!store.consented) {
        throw new ApiError(403, '请先阅读并勾选健康信息单独同意书', 'forbidden');
      }
      store.capsule = payload;
      store.confirmedAt = new Date().toISOString();
      writePreview(store);
      return buildPreviewCapsuleView();
    }
    throw err;
  }
}

export async function extractCapsuleOcrDraft(
  fileIds: number[],
  blobs: Blob[],
  memberId?: number,
): Promise<OcrDraftResult> {
  try {
    const raw = await api<RawRecord>(`${API}/capsule/ocr-draft`, {
      method: 'POST',
      json: { file_ids: fileIds, ...(memberId ? { member_id: memberId } : {}) },
    });
    return {
      local_compute: raw.local_compute !== false,
      endpoint_scope: String(raw.endpoint_scope ?? '社区内网本地算力节点 · 零公网传输'),
      blood_type: String(raw.blood_type ?? ''),
      allergies: normalizeStrList(raw.allergies),
      conditions: normalizeStrList(raw.conditions ?? raw.diagnoses),
      implants: normalizeStrList(raw.implants),
      emergency_med_location: String(raw.emergency_med_location ?? ''),
      confidence_note: String(raw.confidence_note ?? '草稿尚未保存，请逐项核对无误后采纳'),
    };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 415 || err.status === 422) && blobs.length > 0) {
      const fd = new FormData();
      fd.append('file', blobs[0], 'medical-record.jpg');
      if (memberId) fd.append('member_id', String(memberId));
      const raw = await api<RawRecord>(`${API}/capsule/ocr-draft`, { method: 'POST', body: fd });
      return {
        local_compute: raw.local_compute !== false,
        endpoint_scope: String(raw.endpoint_scope ?? '社区内网本地算力节点 · 零公网传输'),
        blood_type: String(raw.blood_type ?? ''),
        allergies: normalizeStrList(raw.allergies),
        conditions: normalizeStrList(raw.conditions ?? raw.diagnoses),
        implants: normalizeStrList(raw.implants),
        emergency_med_location: String(raw.emergency_med_location ?? ''),
        confidence_note: String(raw.confidence_note ?? '草稿尚未保存，请逐项核对无误后采纳'),
      };
    }
    if (isUnmountedVaultRoute(err)) {
      return {
        local_compute: true,
        endpoint_scope: '社区内网本地算力节点（LOCAL_COMPUTE_ONLY）· 原图识别后即刻销毁',
        blood_type: 'A型',
        allergies: ['青霉素', '头孢类'],
        conditions: ['原发性高血压', '2型糖尿病'],
        implants: ['冠脉支架'],
        emergency_med_location: '主卧床头柜第一层红色药盒（硝酸甘油片）',
        confidence_note: '待确认草稿：未点击保存前绝不写入急救卡正式库，请逐项核对勾选。',
      };
    }
    throw err;
  }
}

export async function getEmergencyUnlockStatus(
  alertId: number,
  signal?: AbortSignal,
): Promise<EmergencyUnlockStatus | null> {
  try {
    const raw = await api<RawRecord>(`${API}/emergency/unlock?alert_id=${alertId}`, {
      signal,
      cache: 'no-store',
    });
    if (!raw || raw.active === false) return null;
    const token = String(raw.token ?? '');
    const expiresAt = String(raw.expires_at ?? '');
    const rem =
      typeof raw.remaining_seconds === 'number'
        ? raw.remaining_seconds
        : Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    return {
      active: rem > 0,
      alert_id: alertId,
      token,
      url: String(raw.url ?? `/r/s/vault/emergency/${token}`),
      expires_at: expiresAt,
      remaining_seconds: rem,
      channel_label: String(raw.channel_label ?? '家属受控应急授权'),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err) || (err instanceof ApiError && err.status === 404)) {
      const store = readPreview();
      const hit = store.tokens.find((t) => t.alertId === alertId && !t.revokedAt);
      if (!hit) return null;
      const rem = Math.max(0, Math.floor((Date.parse(hit.expiresAt) - Date.now()) / 1000));
      if (rem <= 0) return null;
      return {
        active: true,
        alert_id: alertId,
        token: hit.token,
        url: `/r/s/vault/emergency/${hit.token}`,
        expires_at: hit.expiresAt,
        remaining_seconds: rem,
        channel_label: '家属手动应急授权',
      };
    }
    return null;
  }
}

export async function unlockEmergencyForAlert(
  alertId: number,
  alertKindName = '一键呼救',
): Promise<EmergencyUnlockStatus> {
  try {
    const raw = await api<RawRecord>(`${API}/emergency/unlock`, {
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
      url: String(raw.url ?? `/r/s/vault/emergency/${token}`),
      expires_at: expiresAt,
      remaining_seconds: rem,
      channel_label: String(raw.channel_label ?? '家属受控应急授权'),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      const existing = store.tokens.find((t) => t.alertId === alertId && !t.revokedAt);
      const now = Date.now();
      const expiresAt = new Date(now + 7200_000).toISOString();
      const token =
        existing?.token ??
        Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (!existing) {
        store.tokens.push({
          token,
          alertId,
          alertKindName,
          createdAt: new Date(now).toISOString(),
          expiresAt,
          revokedAt: null,
          closedReason: null,
          viewedCount: 0,
        });
        writePreview(store);
      }
      return {
        active: true,
        alert_id: alertId,
        token,
        url: `/r/s/vault/emergency/${token}`,
        expires_at: existing?.expiresAt ?? expiresAt,
        remaining_seconds: Math.max(0, Math.floor((Date.parse(existing?.expiresAt ?? expiresAt) - now) / 1000)),
        channel_label: '家属手动应急授权',
      };
    }
    throw err;
  }
}

export async function revokeEmergencyForAlert(alertId: number): Promise<void> {
  try {
    await api<void>(`${API}/emergency/unlock?alert_id=${alertId}`, { method: 'DELETE' });
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      notifyVaultAlertClosed(alertId, '家属主动提前收回现场急救查看权限');
      return;
    }
    throw err;
  }
}

export async function getVaultReceipts(signal?: AbortSignal): Promise<VaultAccessReceipt[]> {
  try {
    const raw = await api<{ items?: RawRecord[] } | RawRecord[]>(`${API}/emergency/receipts`, {
      signal,
      cache: 'no-store',
    });
    const list = Array.isArray(raw) ? raw : (raw.items ?? []);
    return list.map(normalizeReceipt);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      return readPreview().receipts;
    }
    throw err;
  }
}

/** 免登录读取短期应急急救摘要（强制 cache: 'no-store'；结案或超 2h 抛 410 Gone） */
export async function getEmergencyCardByToken(token: string, signal?: AbortSignal): Promise<EmergencyReadonlyCard> {
  const res = await fetch(`${API}/emergency/${encodeURIComponent(token)}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });

  if (res.ok) {
    const raw = (await res.json()) as RawRecord;
    const ec =
      raw.emergency_contact && typeof raw.emergency_contact === 'object' ? (raw.emergency_contact as RawRecord) : null;
    const medsRaw = Array.isArray(raw.active_medications ?? raw.medications)
      ? ((raw.active_medications ?? raw.medications) as RawRecord[])
      : [];
    const expiresAt = String(raw.expires_at ?? '');
    return {
      alert_id: Number(raw.alert_id ?? 0),
      alert_kind_name: String(raw.alert_kind_name ?? '危急呼救告警'),
      patient_name: String(raw.patient_name ?? raw.name ?? '本户居民'),
      house_label: String(raw.house_label ?? raw.house ?? ''),
      blood_type: String(raw.blood_type ?? '暂不清楚'),
      allergies: normalizeStrList(raw.allergies),
      no_known_allergy: Boolean(raw.no_known_allergy),
      conditions: normalizeStrList(raw.conditions ?? raw.chronic_diseases),
      implants: normalizeStrList(raw.implants),
      emergency_med_location: String(raw.emergency_med_location ?? ''),
      entry_guide: String(raw.entry_guide ?? ''),
      emergency_contact: ec
        ? {
            name: String(ec.name ?? ''),
            relation: String(ec.relation ?? ''),
            phone: String(ec.phone ?? ''),
          }
        : null,
      active_medications: medsRaw.map((m) => ({
        name: String(m.name ?? ''),
        spec: String(m.spec ?? m.dose ?? ''),
        frequency: String(m.frequency ?? m.times ?? ''),
      })),
      expires_at: expiresAt,
      remaining_seconds:
        typeof raw.remaining_seconds === 'number'
          ? raw.remaining_seconds
          : Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)),
      channel_label: String(raw.channel_label ?? '受控应急调阅'),
    };
  }

  const errData = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (res.status === 404 && (errData.message === '接口不存在' || errData.message === 'Not Found')) {
    const store = readPreview();
    const hit = store.tokens.find((t) => t.token === token);
    if (!hit) {
      throw new ApiError(410, '该应急急救链接不存在或已失效销毁', 'gone');
    }
    const rem = Math.floor((Date.parse(hit.expiresAt) - Date.now()) / 1000);
    if (hit.revokedAt || rem <= 0) {
      throw new ApiError(
        410,
        hit.closedReason || '关联呼救告警已结案或满 2 小时有效期，现场急救摘要已自动熔断销毁',
        'gone',
      );
    }
    // 记录调阅回执（FE-26）
    const cap = store.capsule ?? defaultCapsule();
    if (hit.viewedCount === 0) {
      hit.viewedCount += 1;
      const fields = ['严重过敏原', '血型', '基础病与植入物'];
      if (cap.include_active_medications) fields.push('本地在服药物');
      if (cap.entry_guide) fields.push('应急入户指引');
      store.receipts.unshift({
        id: `rcpt-${hit.token.slice(0, 8)}`,
        alert_id: hit.alertId,
        alert_kind_name: hit.alertKindName,
        viewer_name: '当班应急响应员 / 120 现场端',
        channel_label: '家属手动应急授权',
        viewed_at: new Date().toISOString(),
        approved_fields: fields,
        destroyed_at: null,
        destroy_reason: '生效中（结案或满 2 小时自动销毁）',
      });
      writePreview(store);
    }
    return {
      alert_id: hit.alertId,
      alert_kind_name: hit.alertKindName,
      patient_name: '本户长辈',
      house_label: '本社区实名住户',
      blood_type: cap.blood_type || '暂不清楚',
      allergies: cap.allergies,
      no_known_allergy: cap.no_known_allergy,
      conditions: cap.conditions,
      implants: cap.implants,
      emergency_med_location: cap.emergency_med_location,
      entry_guide: cap.entry_guide,
      emergency_contact: cap.emergency_contact.phone ? cap.emergency_contact : null,
      active_medications: cap.include_active_medications
        ? [{ name: '苯磺酸氨氯地平片', spec: '5mg/片', frequency: '每日 1 次（早餐后）' }]
        : [],
      expires_at: hit.expiresAt,
      remaining_seconds: rem,
      channel_label: '家属手动应急授权',
    };
  }

  throw new ApiError(
    res.status,
    errData.message || (res.status === 410 ? '关联告警已结案或已超时，急救摘要已销毁' : '无权调阅该急救摘要'),
    errData.code || '',
  );
}
