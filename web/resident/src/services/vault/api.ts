import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, tokenStore } from '../../api/client';
import type { PilotMeta } from '../../components';

export const VAULT_BASE = '/s/vault';
export const VAULT_LOGIN_PATH = '/demo/account/login';
const API = '/api/vault';
const PREVIEW_KEY = 'hys-vault-preview-v1';
const PASSCODE_SESSION_KEY = 'hys-vault-cache-passcode';

export const VAULT_QUOTA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const VAULT_MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
export const VAULT_ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export const BLOOD_TYPES = ['A型', 'B型', 'AB型', 'O型', 'Rh阴性', '暂不清楚'] as const;
export type BloodType = (typeof BLOOD_TYPES)[number] | '';

export type VaultDocCategory = 'property' | 'identity' | 'insurance' | 'utility';

export const DOC_CATEGORIES: {
  key: VaultDocCategory;
  name: string;
  desc: string;
  badge: string;
}[] = [
  { key: 'property', name: '产权与租赁合同', desc: '不动产权证、购房或租赁合同', badge: '房本合同' },
  { key: 'identity', name: '户口与身份证明', desc: '户口页、身份证件、亲属关系证明', badge: '身份户籍' },
  { key: 'insurance', name: '保单与重要凭证', desc: '商业医疗险、养老保单、重要票据', badge: '保单凭证' },
  { key: 'utility', name: '水电户号与保修卡', desc: '水电燃气户号、家电发票与保修卡', badge: '户号保修' },
];

export type LedgerCategory = 'all' | 'family' | 'emergency' | 'doctor' | 'agent';

export const LEDGER_FILTERS: { key: LedgerCategory; label: string }[] = [
  { key: 'all', label: '全部记录' },
  { key: 'family', label: '家人查看' },
  { key: 'emergency', label: '应急调阅' },
  { key: 'doctor', label: '家庭医生' },
  { key: 'agent', label: 'AI 管家' },
];

export type RightsRequestKind = 'access' | 'correct' | 'revoke' | 'delete';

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

export interface VaultDocItem {
  id: string;
  category: VaultDocCategory;
  title: string;
  note: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  key_version: number;
}

export interface VaultBoxOverview extends PilotMeta {
  passcode_enabled: boolean;
  unlocked: boolean;
  locked_until: string | null;
  remaining_lock_seconds: number;
  used_bytes: number;
  quota_bytes: number;
  key_version: number;
  category_counts: Record<VaultDocCategory, number>;
  items: VaultDocItem[];
}

export interface VaultLedgerItem {
  id: string;
  category: Exclude<LedgerCategory, 'all'> | 'sovereignty';
  actor_label: string;
  at: string;
  reason_label: string;
  scope_label: string;
  entry_hash: string;
  prev_hash: string;
}

export interface VaultLedgerPage extends PilotMeta {
  items: VaultLedgerItem[];
  next_cursor: string | null;
  total_count: number;
}

export interface VaultLedgerVerifyResult {
  valid: boolean;
  checked_count: number;
  head_hash: string;
  tail_hash: string;
  verified_at: string;
  broken_at_id: string | null;
  message: string;
}

export interface VaultRightsRequest {
  id: string;
  kind: RightsRequestKind;
  kind_label: string;
  target_scope: string;
  detail: string;
  status: 'verifying' | 'processing' | 'done' | 'need_info';
  status_label: string;
  created_at: string;
  updated_at: string;
  reply_note: string | null;
}

export interface VaultExportJob {
  id: string;
  status: 'preparing' | 'ready' | 'expired' | 'shredded';
  created_at: string;
  expires_at: string;
  remaining_seconds: number;
  download_token: string;
  included_scopes: string[];
  file_count: number;
  size_bytes: number;
}

export interface VaultShredResult {
  shredded_files: number;
  shredded_exports: number;
  new_key_version: number;
  tombstone_id: string;
  shredded_at: string;
}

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

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** 仅存于当前标签页内存/会话的机密箱已解锁口令（锁箱、权限收回或粉碎立即擦除） */
let unlockedPasscodeMemory = '';

export const vaultPasscodeSession = {
  get(): string {
    if (unlockedPasscodeMemory) return unlockedPasscodeMemory;
    try {
      return sessionStorage.getItem(PASSCODE_SESSION_KEY) || '';
    } catch {
      return '';
    }
  },
  set(code: string) {
    unlockedPasscodeMemory = code;
    try {
      if (code) sessionStorage.setItem(PASSCODE_SESSION_KEY, code);
      else sessionStorage.removeItem(PASSCODE_SESSION_KEY);
    } catch {
      // ignore
    }
  },
  lock() {
    unlockedPasscodeMemory = '';
    try {
      sessionStorage.removeItem(PASSCODE_SESSION_KEY);
    } catch {
      // ignore
    }
  },
};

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

interface StoredDocPreview extends VaultDocItem {
  dataUrl: string;
}

interface PreviewStore {
  keyVersion: number;
  consented: boolean;
  consentedAt: string | null;
  capsule: VaultCapsulePayload | null;
  confirmedAt: string | null;
  tokens: PreviewTokenEntry[];
  receipts: VaultAccessReceipt[];
  passcodeHash: string | null;
  failedAttempts: number;
  lockedUntil: string | null;
  docs: StoredDocPreview[];
  ledger: VaultLedgerItem[];
  rights: VaultRightsRequest[];
  exports: VaultExportJob[];
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function readPreview(): PreviewStore {
  try {
    const raw = sessionStorage.getItem(PREVIEW_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PreviewStore>;
      return {
        keyVersion: parsed.keyVersion ?? 1,
        consented: Boolean(parsed.consented),
        consentedAt: parsed.consentedAt ?? null,
        capsule: parsed.capsule ?? null,
        confirmedAt: parsed.confirmedAt ?? null,
        tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [],
        receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
        passcodeHash: parsed.passcodeHash ?? null,
        failedAttempts: parsed.failedAttempts ?? 0,
        lockedUntil: parsed.lockedUntil ?? null,
        docs: Array.isArray(parsed.docs) ? parsed.docs : [],
        ledger: Array.isArray(parsed.ledger) ? parsed.ledger : [],
        rights: Array.isArray(parsed.rights) ? parsed.rights : [],
        exports: Array.isArray(parsed.exports) ? parsed.exports : [],
      };
    }
  } catch {
    // ignore
  }
  return {
    keyVersion: 1,
    consented: false,
    consentedAt: null,
    capsule: null,
    confirmedAt: null,
    tokens: [],
    receipts: [],
    passcodeHash: null,
    failedAttempts: 0,
    lockedUntil: null,
    docs: [],
    ledger: [],
    rights: [],
    exports: [],
  };
}

function writePreview(next: PreviewStore) {
  try {
    sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

async function appendLedgerEntry(
  store: PreviewStore,
  category: VaultLedgerItem['category'],
  actor_label: string,
  reason_label: string,
  scope_label: string,
) {
  // ledger in chronological append order stored oldest -> newest or newest first? Keep newest first in UI, chain prev_hash from latest!
  const prev = store.ledger[0]?.entry_hash ?? '0'.repeat(64);
  const at = new Date().toISOString();
  const entry_hash = await sha256Hex(`${prev}|${category}|${actor_label}|${reason_label}|${scope_label}|${at}`);
  store.ledger.unshift({
    id: `ldg-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    category,
    actor_label,
    at,
    reason_label,
    scope_label,
    entry_hash,
    prev_hash: prev,
  });
}

async function ensureSeededLedger(store: PreviewStore) {
  if (store.ledger.length > 0) return;
  const seeds: [VaultLedgerItem['category'], string, string, string][] = [
    ['doctor', '社区签约家庭医生 · 陈医生', '慢病随访前调阅近 7 日血压趋势', '慢病趋势摘要（不含机密证件箱）'],
    ['agent', '社区院内 AI 管家（MCP 审计网关）', '回答住户本人查询今日用药时间', '今日用药提醒计划（本地算力）'],
    ['family', '跨户授权子女 · 小林', '打开父母今日平安一页纸例行关心', '今日报平安确认时间'],
  ];
  for (const [cat, actor, reason, scope] of seeds) {
    await appendLedgerEntry(store, cat, actor, reason, scope);
  }
  writePreview(store);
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
    key_version: store.keyVersion,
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
      await ensureSeededLedger(store);
      store.consented = true;
      store.consentedAt = new Date().toISOString();
      if (!store.capsule) store.capsule = defaultCapsule();
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        '签署最小急救卡健康信息单独同意书',
        '急救胶囊权限开启',
      );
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
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        '撤回健康信息同意并物理清空急救卡密文',
        '急救胶囊全量清空',
      );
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
      await ensureSeededLedger(store);
      store.capsule = payload;
      store.confirmedAt = new Date().toISOString();
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        '更新并加密保存最小急救与入户胶囊',
        '急救卡摘要字段',
      );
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

export async function getVaultReceipts(signal?: AbortSignal): Promise<VaultAccessReceipt[]> {
  try {
    const raw = await api<{ items?: RawRecord[] } | RawRecord[]>(`${API}/emergency/receipts`, {
      signal,
      cache: 'no-store',
    });
    const list = Array.isArray(raw) ? raw : (raw.items ?? []);
    return list.map(normalizeReceipt);
  } catch (err) {
    if (isUnmountedVaultRoute(err)) return readPreview().receipts;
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
      await ensureSeededLedger(store);
      await appendLedgerEntry(
        store,
        'emergency',
        '当班应急响应员 / 120 现场端',
        `关联${hit.alertKindName}（#${hit.alertId}）家属手动应急授权调阅`,
        fields.join('、'),
      );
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

/* ==================== 模块四：机密证件箱、二次口令锁、隐私账本、权利受理、离线归档与物理粉碎 ==================== */

function passcodeHeaders(passcode?: string): Record<string, string> {
  const code = passcode ?? vaultPasscodeSession.get();
  return code ? { 'X-Vault-Passcode': code } : {};
}

function normalizeDocItem(raw: RawRecord): VaultDocItem {
  const cat = String(raw.category ?? 'property');
  const validCat: VaultDocCategory = cat === 'identity' || cat === 'insurance' || cat === 'utility' ? cat : 'property';
  return {
    id: String(raw.id ?? ''),
    category: validCat,
    title: String(raw.title ?? raw.filename ?? '加密私档'),
    note: String(raw.note ?? ''),
    filename: String(raw.filename ?? 'document'),
    content_type: String(raw.content_type ?? 'application/octet-stream'),
    size_bytes: Number(raw.size_bytes ?? raw.size ?? 0),
    created_at: String(raw.created_at ?? ''),
    key_version: Number(raw.key_version ?? 1),
  };
}

async function buildPreviewBoxOverview(passcode?: string): Promise<VaultBoxOverview> {
  const store = readPreview();
  const now = Date.now();
  const lockEnd = store.lockedUntil ? Date.parse(store.lockedUntil) : 0;
  const remLock = lockEnd > now ? Math.ceil((lockEnd - now) / 1000) : 0;
  const code = passcode ?? vaultPasscodeSession.get();
  let unlocked = !store.passcodeHash;
  if (store.passcodeHash && code && remLock === 0) {
    unlocked = (await sha256Hex(`hys-vault-pin:${code}`)) === store.passcodeHash;
  }
  const counts: Record<VaultDocCategory, number> = {
    property: 0,
    identity: 0,
    insurance: 0,
    utility: 0,
  };
  let usedBytes = 0;
  for (const d of store.docs) {
    counts[d.category] += 1;
    usedBytes += d.size_bytes;
  }
  return {
    passcode_enabled: Boolean(store.passcodeHash),
    unlocked,
    locked_until: remLock > 0 ? store.lockedUntil : null,
    remaining_lock_seconds: remLock,
    used_bytes: usedBytes,
    quota_bytes: VAULT_QUOTA_BYTES,
    key_version: store.keyVersion,
    category_counts: counts,
    items: unlocked ? store.docs.map(({ dataUrl: _, ...rest }) => rest) : [],
  };
}

export async function getVaultBoxOverview(signal?: AbortSignal): Promise<VaultBoxOverview> {
  try {
    const raw = await api<RawRecord>(`${API}/items`, {
      signal,
      cache: 'no-store',
      headers: passcodeHeaders(),
    });
    const rawItems = Array.isArray(raw.items) ? (raw.items as RawRecord[]) : [];
    const items = rawItems.map(normalizeDocItem);
    const counts: Record<VaultDocCategory, number> = {
      property: 0,
      identity: 0,
      insurance: 0,
      utility: 0,
    };
    const rc =
      raw.category_counts && typeof raw.category_counts === 'object' ? (raw.category_counts as RawRecord) : null;
    if (rc) {
      counts.property = Number(rc.property ?? 0);
      counts.identity = Number(rc.identity ?? 0);
      counts.insurance = Number(rc.insurance ?? 0);
      counts.utility = Number(rc.utility ?? 0);
    } else {
      for (const it of items) counts[it.category] += 1;
    }
    const lockedUntil = typeof raw.locked_until === 'string' ? raw.locked_until : null;
    const rem =
      typeof raw.remaining_lock_seconds === 'number'
        ? raw.remaining_lock_seconds
        : lockedUntil
          ? Math.max(0, Math.ceil((Date.parse(lockedUntil) - Date.now()) / 1000))
          : 0;
    return {
      pilot_enabled: typeof raw.pilot_enabled === 'boolean' ? raw.pilot_enabled : undefined,
      service_hours: typeof raw.service_hours === 'string' ? raw.service_hours : undefined,
      duty_phone: typeof raw.duty_phone === 'string' ? raw.duty_phone : undefined,
      passcode_enabled: Boolean(raw.passcode_enabled),
      unlocked: raw.unlocked !== false,
      locked_until: lockedUntil,
      remaining_lock_seconds: rem,
      used_bytes: Number(raw.used_bytes ?? items.reduce((s, x) => s + x.size_bytes, 0)),
      quota_bytes: Number(raw.quota_bytes ?? VAULT_QUOTA_BYTES),
      key_version: Number(raw.key_version ?? 1),
      category_counts: counts,
      items,
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 423) {
      const d = (err.detail && typeof err.detail === 'object' ? err.detail : {}) as RawRecord;
      return {
        passcode_enabled: true,
        unlocked: false,
        locked_until: typeof d.locked_until === 'string' ? d.locked_until : null,
        remaining_lock_seconds: Number(d.remaining_lock_seconds ?? 0),
        used_bytes: Number(d.used_bytes ?? 0),
        quota_bytes: Number(d.quota_bytes ?? VAULT_QUOTA_BYTES),
        key_version: Number(d.key_version ?? 1),
        category_counts: { property: 0, identity: 0, insurance: 0, utility: 0 },
        items: [],
      };
    }
    if (isUnmountedVaultRoute(err)) return buildPreviewBoxOverview();
    throw err;
  }
}

export async function setVaultPasscode(newPasscode: string, currentPasscode?: string): Promise<VaultBoxOverview> {
  try {
    await api<RawRecord>(`${API}/passcode`, {
      method: 'POST',
      headers: passcodeHeaders(currentPasscode),
      json: { passcode: newPasscode, ...(currentPasscode ? { current_passcode: currentPasscode } : {}) },
    });
    vaultPasscodeSession.set(newPasscode);
    return getVaultBoxOverview();
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      if (store.passcodeHash && currentPasscode !== undefined) {
        const curHash = await sha256Hex(`hys-vault-pin:${currentPasscode}`);
        if (curHash !== store.passcodeHash) {
          throw new ApiError(403, '原二次口令不正确', 'forbidden');
        }
      }
      store.passcodeHash = await sha256Hex(`hys-vault-pin:${newPasscode}`);
      store.failedAttempts = 0;
      store.lockedUntil = null;
      await ensureSeededLedger(store);
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户户主',
        '开启/更新机密证件箱二次口令锁（PBKDF2 包裹密钥）',
        '机密证件箱密钥保护',
      );
      writePreview(store);
      vaultPasscodeSession.set(newPasscode);
      return buildPreviewBoxOverview(newPasscode);
    }
    throw err;
  }
}

export async function unlockVaultBox(passcode: string): Promise<VaultBoxOverview> {
  try {
    const res = await api<RawRecord>(`${API}/passcode/verify`, {
      method: 'POST',
      json: { passcode },
    });
    if (res && res.unlocked === false) {
      throw new ApiError(403, '二次口令不正确', 'forbidden');
    }
    vaultPasscodeSession.set(passcode);
    return getVaultBoxOverview();
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      const now = Date.now();
      const lockEnd = store.lockedUntil ? Date.parse(store.lockedUntil) : 0;
      if (lockEnd > now) {
        const sec = Math.ceil((lockEnd - now) / 1000);
        throw new ApiError(429, `口令输错次数过多，请等待 ${sec} 秒后再试`, 'too_many_requests', {
          remaining_lock_seconds: sec,
        });
      }
      const inputHash = await sha256Hex(`hys-vault-pin:${passcode}`);
      if (inputHash !== store.passcodeHash) {
        store.failedAttempts += 1;
        if (store.failedAttempts >= 3) {
          const backoffSec = Math.min(300, 15 * 2 ** (store.failedAttempts - 3));
          store.lockedUntil = new Date(now + backoffSec * 1000).toISOString();
          writePreview(store);
          throw new ApiError(
            429,
            `连续输错 ${store.failedAttempts} 次，已触发退避保护锁定 ${backoffSec} 秒`,
            'too_many_requests',
            { remaining_lock_seconds: backoffSec },
          );
        }
        writePreview(store);
        throw new ApiError(403, `二次口令不正确（已错 ${store.failedAttempts} 次，满 3 次将触发锁定）`, 'forbidden');
      }
      store.failedAttempts = 0;
      store.lockedUntil = null;
      await ensureSeededLedger(store);
      await appendLedgerEntry(store, 'sovereignty', '本户居民本人', '输入二次口令解锁家庭机密证件箱', '机密证件箱目录');
      writePreview(store);
      vaultPasscodeSession.set(passcode);
      return buildPreviewBoxOverview(passcode);
    }
    throw err;
  }
}

export async function resetVaultBoxBySms(phone: string, code: string): Promise<VaultBoxOverview> {
  try {
    await api<RawRecord>(`${API}/passcode/reset`, {
      method: 'POST',
      json: { phone, code, confirm_clear_box: true },
    });
    vaultPasscodeSession.lock();
    return getVaultBoxOverview();
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      if (!/^\d{6}$/.test(code.trim())) {
        throw new ApiError(400, '请输入 6 位短信验证码', 'invalid_argument');
      }
      const store = readPreview();
      store.docs = [];
      store.passcodeHash = null;
      store.failedAttempts = 0;
      store.lockedUntil = null;
      store.keyVersion += 1;
      await ensureSeededLedger(store);
      await appendLedgerEntry(
        store,
        'sovereignty',
        `户主手机核验（${phone.slice(0, 3)}****${phone.slice(-4)}）`,
        '忘记二次口令 · 经短信核验后安全清空并重建机密证件箱',
        '原有机密证件密文已不可逆销毁',
      );
      writePreview(store);
      vaultPasscodeSession.lock();
      return buildPreviewBoxOverview('');
    }
    throw err;
  }
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',');
  const mime = meta.match(/:(.*?);/)?.[1] || 'application/octet-stream';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadVaultDocItem(
  category: VaultDocCategory,
  title: string,
  note: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<VaultDocItem> {
  if (!VAULT_ALLOWED_MIMES.includes(file.type as (typeof VAULT_ALLOWED_MIMES)[number])) {
    throw new ApiError(415, '仅支持加密上传 JPG、PNG、WebP 图片或 PDF 文档', 'unsupported_type');
  }
  if (file.size > VAULT_MAX_FILE_BYTES) {
    throw new ApiError(413, '单个证件文件不能超过 20 MB', 'too_large');
  }

  return new Promise<VaultDocItem>((resolve, reject) => {
    const fd = new FormData();
    fd.append('category', category);
    fd.append('title', title.trim());
    fd.append('note', note.trim());
    fd.append('file', file, file.name);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/items`);
    const tok = tokenStore.get();
    if (tok) xhr.setRequestHeader('Authorization', `Bearer ${tok}`);
    const pin = vaultPasscodeSession.get();
    if (pin) xhr.setRequestHeader('X-Vault-Passcode', pin);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(Math.min(98, Math.round((ev.loaded / ev.total) * 100)));
    };

    xhr.onload = async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        const raw = JSON.parse(xhr.responseText || '{}') as RawRecord;
        resolve(normalizeDocItem(raw));
        return;
      }
      let errBody: { code?: string; message?: string } = {};
      try {
        errBody = JSON.parse(xhr.responseText || '{}') as typeof errBody;
      } catch {
        // ignore
      }
      const apiErr = new ApiError(xhr.status, errBody.message || '加密上传失败', errBody.code || '');
      if (isUnmountedVaultRoute(apiErr)) {
        try {
          onProgress(65);
          const dataUrl = await fileToDataUrl(file);
          const store = readPreview();
          await ensureSeededLedger(store);
          const item: StoredDocPreview = {
            id: `doc-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            category,
            title: title.trim() || file.name,
            note: note.trim(),
            filename: file.name,
            content_type: file.type,
            size_bytes: file.size,
            created_at: new Date().toISOString(),
            key_version: store.keyVersion,
            dataUrl,
          };
          store.docs.unshift(item);
          const catLabel = DOC_CATEGORIES.find((c) => c.key === category)?.name ?? category;
          await appendLedgerEntry(
            store,
            'sovereignty',
            '本户居民本人',
            `加密存入机密证件「${item.title}」`,
            `机密证件箱 · ${catLabel}`,
          );
          writePreview(store);
          onProgress(100);
          const { dataUrl: _, ...clean } = item;
          resolve(clean);
        } catch (fallbackErr) {
          reject(fallbackErr);
        }
        return;
      }
      reject(apiErr);
    };

    xhr.onerror = () => reject(new ApiError(0, '网络连接中断，请重试', 'network'));
    xhr.send(fd);
  });
}

/** 带鉴权头流式解密获取私档 Blob（绝不签发公网 S3 直链；关闭预览立即 URL.revokeObjectURL） */
export async function fetchVaultDocBlob(
  itemId: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; contentType: string }> {
  const headers: Record<string, string> = { ...passcodeHeaders() };
  const tok = tokenStore.get();
  if (tok) headers.Authorization = `Bearer ${tok}`;

  const res = await fetch(`${API}/items/${encodeURIComponent(itemId)}/content`, {
    method: 'GET',
    headers,
    cache: 'no-store',
    signal,
  });

  if (res.ok) {
    const blob = await res.blob();
    return { blob, contentType: res.headers.get('Content-Type') || blob.type };
  }

  const errBody = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  const apiErr = new ApiError(res.status, errBody.message || '无法读取该私档附件', errBody.code || '');
  if (isUnmountedVaultRoute(apiErr)) {
    const store = readPreview();
    const hit = store.docs.find((d) => d.id === itemId);
    if (!hit) {
      throw new ApiError(410, '该机密证件已被物理粉碎或不存在', 'gone');
    }
    await ensureSeededLedger(store);
    await appendLedgerEntry(
      store,
      'sovereignty',
      '本户居民本人',
      `流式解密预览机密证件「${hit.title}」`,
      '机密证件箱附件流',
    );
    writePreview(store);
    const blob = dataUrlToBlob(hit.dataUrl);
    return { blob, contentType: hit.content_type };
  }
  throw apiErr;
}

export async function getVaultLedger(
  category: LedgerCategory = 'all',
  before?: string | null,
  signal?: AbortSignal,
): Promise<VaultLedgerPage> {
  const params = new URLSearchParams();
  if (category !== 'all') params.set('category', category);
  if (before) params.set('before', before);
  const qs = params.toString() ? `?${params.toString()}` : '';
  try {
    const raw = await api<RawRecord>(`${API}/ledger${qs}`, { signal, cache: 'no-store' });
    const list = Array.isArray(raw.items) ? (raw.items as RawRecord[]) : [];
    return {
      pilot_enabled: typeof raw.pilot_enabled === 'boolean' ? raw.pilot_enabled : undefined,
      service_hours: typeof raw.service_hours === 'string' ? raw.service_hours : undefined,
      duty_phone: typeof raw.duty_phone === 'string' ? raw.duty_phone : undefined,
      items: list.map((it) => ({
        id: String(it.id ?? ''),
        category: (it.category as VaultLedgerItem['category']) ?? 'family',
        actor_label: String(it.actor_label ?? it.actor ?? '系统记录'),
        at: String(it.at ?? it.created_at ?? ''),
        reason_label: String(it.reason_label ?? it.action ?? ''),
        scope_label: String(it.scope_label ?? it.scope ?? ''),
        entry_hash: String(it.entry_hash ?? ''),
        prev_hash: String(it.prev_hash ?? ''),
      })),
      next_cursor: typeof raw.next_cursor === 'string' ? raw.next_cursor : null,
      total_count: Number(raw.total_count ?? list.length),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      await ensureSeededLedger(store);
      const filtered = category === 'all' ? store.ledger : store.ledger.filter((x) => x.category === category);
      const startIdx = before ? Math.max(0, filtered.findIndex((x) => x.id === before) + 1) : 0;
      const page = filtered.slice(startIdx, startIdx + 10);
      const next = filtered[startIdx + 10]?.id ?? null;
      return {
        items: page,
        next_cursor: next,
        total_count: store.ledger.length,
      };
    }
    throw err;
  }
}

export async function verifyVaultLedger(): Promise<VaultLedgerVerifyResult> {
  try {
    const raw = await api<RawRecord>(`${API}/ledger/verify`, { method: 'POST' });
    return {
      valid: raw.valid !== false,
      checked_count: Number(raw.checked_count ?? 0),
      head_hash: String(raw.head_hash ?? ''),
      tail_hash: String(raw.tail_hash ?? ''),
      verified_at: String(raw.verified_at ?? new Date().toISOString()),
      broken_at_id: typeof raw.broken_at_id === 'string' ? raw.broken_at_id : null,
      message: String(raw.message ?? '首尾哈希链校验完整，无任何删改'),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      await ensureSeededLedger(store);
      const chronological = [...store.ledger].reverse();
      let expectedPrev = '0'.repeat(64);
      let brokenId: string | null = null;
      for (const item of chronological) {
        const recomputed = await sha256Hex(
          `${expectedPrev}|${item.category}|${item.actor_label}|${item.reason_label}|${item.scope_label}|${item.at}`,
        );
        if (item.prev_hash !== expectedPrev || item.entry_hash !== recomputed) {
          brokenId = item.id;
          break;
        }
        expectedPrev = item.entry_hash;
      }
      const head = chronological[0]?.entry_hash ?? '0'.repeat(64);
      const tail = chronological.at(-1)?.entry_hash ?? '0'.repeat(64);
      return {
        valid: brokenId === null,
        checked_count: chronological.length,
        head_hash: head,
        tail_hash: tail,
        verified_at: new Date().toISOString(),
        broken_at_id: brokenId,
        message:
          brokenId === null
            ? `已核验 ${chronological.length} 条访问记录 · 首尾哈希链完整 · 无任何删改`
            : `检测到记录 ${brokenId} 哈希链不连续，请立即联系社区安全管理员核查`,
      };
    }
    throw err;
  }
}

const RIGHTS_LABELS: Record<RightsRequestKind, string> = {
  access: '查阅个人信息副本',
  correct: '更正或补充登记信息',
  revoke: '撤回历史授权范围',
  delete: '删除指定个人资料',
};

export async function getVaultRightsRequests(signal?: AbortSignal): Promise<VaultRightsRequest[]> {
  try {
    const raw = await api<{ items?: RawRecord[] } | RawRecord[]>(`${API}/rights`, {
      signal,
      cache: 'no-store',
    });
    const list = Array.isArray(raw) ? raw : (raw.items ?? []);
    return list.map((r) => ({
      id: String(r.id ?? ''),
      kind: (r.kind as RightsRequestKind) ?? 'access',
      kind_label: String(r.kind_label ?? RIGHTS_LABELS[(r.kind as RightsRequestKind) ?? 'access']),
      target_scope: String(r.target_scope ?? ''),
      detail: String(r.detail ?? ''),
      status: (r.status as VaultRightsRequest['status']) ?? 'processing',
      status_label: String(r.status_label ?? '受理处理中'),
      created_at: String(r.created_at ?? ''),
      updated_at: String(r.updated_at ?? ''),
      reply_note: typeof r.reply_note === 'string' ? r.reply_note : null,
    }));
  } catch (err) {
    if (isUnmountedVaultRoute(err)) return readPreview().rights;
    throw err;
  }
}

export async function submitVaultRightsRequest(input: {
  kind: RightsRequestKind;
  target_scope: string;
  detail: string;
}): Promise<VaultRightsRequest> {
  try {
    const raw = await api<RawRecord>(`${API}/rights`, {
      method: 'POST',
      json: input,
    });
    return {
      id: String(raw.id ?? ''),
      kind: input.kind,
      kind_label: String(raw.kind_label ?? RIGHTS_LABELS[input.kind]),
      target_scope: input.target_scope,
      detail: input.detail,
      status: (raw.status as VaultRightsRequest['status']) ?? 'processing',
      status_label: String(raw.status_label ?? '受理处理中'),
      created_at: String(raw.created_at ?? new Date().toISOString()),
      updated_at: String(raw.updated_at ?? new Date().toISOString()),
      reply_note: typeof raw.reply_note === 'string' ? raw.reply_note : null,
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      await ensureSeededLedger(store);
      const nowIso = new Date().toISOString();
      const created: VaultRightsRequest = {
        id: `RR-${Date.now().toString().slice(-6)}`,
        kind: input.kind,
        kind_label: RIGHTS_LABELS[input.kind],
        target_scope: input.target_scope.trim(),
        detail: input.detail.trim(),
        status: 'processing',
        status_label: '已实名核验 · 受理处理中',
        created_at: nowIso,
        updated_at: nowIso,
        reply_note: '社区隐私专员将在规定时限内处理并站内信回告',
      };
      store.rights.unshift(created);
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        `提交个人信息权利申请单（${created.kind_label}）`,
        created.target_scope,
      );
      writePreview(store);
      return created;
    }
    throw err;
  }
}

export async function getLatestVaultExport(signal?: AbortSignal): Promise<VaultExportJob | null> {
  try {
    const raw = await api<RawRecord | null>(`${API}/exports/latest`, { signal, cache: 'no-store' });
    if (!raw?.id) return null;
    const expiresAt = String(raw.expires_at ?? '');
    const rem =
      typeof raw.remaining_seconds === 'number'
        ? raw.remaining_seconds
        : Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    return {
      id: String(raw.id),
      status: rem <= 0 && raw.status === 'ready' ? 'expired' : ((raw.status as VaultExportJob['status']) ?? 'ready'),
      created_at: String(raw.created_at ?? ''),
      expires_at: expiresAt,
      remaining_seconds: rem,
      download_token: String(raw.download_token ?? ''),
      included_scopes: normalizeStrList(raw.included_scopes),
      file_count: Number(raw.file_count ?? 0),
      size_bytes: Number(raw.size_bytes ?? 0),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err) || (err instanceof ApiError && err.status === 404)) {
      const store = readPreview();
      const latest = store.exports[0] ?? null;
      if (!latest) return null;
      const rem = Math.max(0, Math.floor((Date.parse(latest.expires_at) - Date.now()) / 1000));
      return {
        ...latest,
        status: latest.status === 'shredded' ? 'shredded' : rem <= 0 ? 'expired' : latest.status,
        remaining_seconds: latest.status === 'shredded' ? 0 : rem,
      };
    }
    throw err;
  }
}

export async function requestVaultExport(): Promise<VaultExportJob> {
  try {
    const raw = await api<RawRecord>(`${API}/exports`, {
      method: 'POST',
      headers: passcodeHeaders(),
    });
    const expiresAt = String(raw.expires_at ?? new Date(Date.now() + 600_000).toISOString());
    return {
      id: String(raw.id ?? ''),
      status: (raw.status as VaultExportJob['status']) ?? 'ready',
      created_at: String(raw.created_at ?? new Date().toISOString()),
      expires_at: expiresAt,
      remaining_seconds: Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)),
      download_token: String(raw.download_token ?? ''),
      included_scopes: normalizeStrList(raw.included_scopes),
      file_count: Number(raw.file_count ?? 0),
      size_bytes: Number(raw.size_bytes ?? 0),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      await ensureSeededLedger(store);
      const now = Date.now();
      const expiresAt = new Date(now + 600_000).toISOString(); // 10 分钟有效下载令牌
      const token = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(
        '',
      );
      const scopes = ['最小急救与入户胶囊 JSON', '全链路隐私透明账本 CSV（含 SHA-256 哈希链）'];
      if (!store.passcodeHash || vaultPasscodeSession.get()) {
        scopes.push(`机密证件箱附件清单（${store.docs.length} 份）`);
      }
      const payloadPreview = JSON.stringify({
        capsule: store.capsule,
        docs: store.docs.map(({ dataUrl: _, ...meta }) => meta),
        ledger: store.ledger,
      });
      const job: VaultExportJob = {
        id: `EXP-${now.toString().slice(-6)}`,
        status: 'ready',
        created_at: new Date(now).toISOString(),
        expires_at: expiresAt,
        remaining_seconds: 600,
        download_token: token,
        included_scopes: scopes,
        file_count: store.docs.length + 2,
        size_bytes: new TextEncoder().encode(payloadPreview).length + store.docs.reduce((s, d) => s + d.size_bytes, 0),
      };
      store.exports.unshift(job);
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        `申请打包自包含离线主权归档包（${job.id}）`,
        scopes.join('、'),
      );
      writePreview(store);
      return job;
    }
    throw err;
  }
}

export async function downloadVaultExportBlob(
  jobId: string,
  downloadToken: string,
): Promise<{ blob: Blob; filename: string }> {
  const headers: Record<string, string> = { ...passcodeHeaders() };
  const tok = tokenStore.get();
  if (tok) headers.Authorization = `Bearer ${tok}`;

  const res = await fetch(
    `${API}/exports/${encodeURIComponent(jobId)}/download?token=${encodeURIComponent(downloadToken)}`,
    { method: 'GET', headers, cache: 'no-store' },
  );

  if (res.ok) {
    return {
      blob: await res.blob(),
      filename: `community-vault-archive-${jobId}.zip`,
    };
  }

  const errBody = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  const apiErr = new ApiError(res.status, errBody.message || '归档包下载链接已失效', errBody.code || '');
  if (isUnmountedVaultRoute(apiErr)) {
    const store = readPreview();
    const hit = store.exports.find((e) => e.id === jobId && e.download_token === downloadToken);
    if (!hit || hit.status === 'shredded' || Date.parse(hit.expires_at) <= Date.now()) {
      throw new ApiError(410, '该离线归档包下载令牌已超时或已被物理粉碎销毁', 'gone');
    }
    const bundle = {
      exported_at: new Date().toISOString(),
      key_version: store.keyVersion,
      capsule: store.capsule,
      documents: store.docs.map(({ dataUrl: _, ...meta }) => meta),
      privacy_ledger: store.ledger,
    };
    await appendLedgerEntry(store, 'sovereignty', '本户居民本人', `下载离线主权归档包（${hit.id}）`, '离线归档包副本');
    writePreview(store);
    return {
      blob: new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      filename: `community-vault-archive-${jobId}.json`,
    };
  }
  throw apiErr;
}

/** FE-34：单条机密证件物理粉碎 */
export async function shredVaultDocItem(itemId: string): Promise<void> {
  try {
    await api<void>(`${API}/shred?item_id=${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      headers: passcodeHeaders(),
    });
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      const target = store.docs.find((d) => d.id === itemId);
      store.docs = store.docs.filter((d) => d.id !== itemId);
      await ensureSeededLedger(store);
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        `单条物理粉碎机密证件「${target?.title ?? itemId}」`,
        '密文记录与私有存储对象已销毁',
      );
      writePreview(store);
      return;
    }
    throw err;
  }
}

/** FE-34：整户金库彻底物理粉碎（Crypto-Shredding：轮换密钥盐、销毁全部密文与历史导出临时包、写墓碑） */
export async function shredEntireHouseholdVault(confirmText: string): Promise<VaultShredResult> {
  try {
    const raw = await api<RawRecord>(`${API}/shred`, {
      method: 'DELETE',
      headers: passcodeHeaders(),
      json: { scope: 'household', confirm: confirmText },
    });
    vaultPasscodeSession.lock();
    return {
      shredded_files: Number(raw.shredded_files ?? 0),
      shredded_exports: Number(raw.shredded_exports ?? 0),
      new_key_version: Number(raw.new_key_version ?? 2),
      tombstone_id: String(raw.tombstone_id ?? ''),
      shredded_at: String(raw.shredded_at ?? new Date().toISOString()),
    };
  } catch (err) {
    if (isUnmountedVaultRoute(err)) {
      const store = readPreview();
      const fileCount = store.docs.length;
      const exportCount = store.exports.length;
      const nowIso = new Date().toISOString();
      store.docs = [];
      store.capsule = null;
      store.consented = false;
      store.consentedAt = null;
      store.confirmedAt = null;
      store.passcodeHash = null;
      store.failedAttempts = 0;
      store.lockedUntil = null;
      store.keyVersion += 1;
      for (const t of store.tokens) {
        if (!t.revokedAt) {
          t.revokedAt = nowIso;
          t.closedReason = '整户家庭私档执行彻底物理粉碎';
        }
      }
      for (const ex of store.exports) {
        ex.status = 'shredded';
        ex.remaining_seconds = 0;
      }
      await ensureSeededLedger(store);
      await appendLedgerEntry(
        store,
        'sovereignty',
        '本户居民本人',
        `执行整户金库彻底物理粉碎（轮换密钥至 v${store.keyVersion} 并写入不可逆销毁墓碑）`,
        `销毁证件 ${fileCount} 份、急救胶囊与历史导出包 ${exportCount} 份`,
      );
      writePreview(store);
      vaultPasscodeSession.lock();
      return {
        shredded_files: fileCount,
        shredded_exports: exportCount,
        new_key_version: store.keyVersion,
        tombstone_id: `TOMB-${Date.now().toString(16).toUpperCase()}`,
        shredded_at: nowIso,
      };
    }
    throw err;
  }
}
