import { api } from '../../api/client';
import type { PilotMeta } from '../../components';

const API = '/api/family-care';
export const CARE_PATH = '/demo/elder/care';
export const FAMILY_CARE_PATH = '/demo/elder/family';
export const DUTY_CARE_PATH = '/demo/elder/duty';

export interface CareCheckin {
  state: 'reported' | 'pending' | 'empty' | 'stale' | 'away';
  label: string;
  confirmed_at: string | null;
  confirmed_day: string | null;
  updated_at: string;
  source: string;
  away?: boolean;
  away_note?: string | null;
  away_until?: string | null;
  reminder_status?: 'available' | 'sent' | 'cooldown' | 'away' | 'unavailable';
  cooldown_seconds?: number | null;
  invitation_id?: string | null;
}

export type CareScope =
  | 'view_checkin'
  | 'request_visit'
  | 'medication_rate'
  | 'medication_name'
  | 'chronic'
  | 'security';

export interface CarePerson {
  id: number;
  name: string;
  house?: string;
  relation?: string;
  view_checkin: boolean;
  request_visit: boolean;
  medication_rate: boolean;
  medication_name: boolean;
  chronic: boolean;
  security: boolean;
  /** 后端是否已返回细粒度分项字段（BE-11 合入后为 true） */
  extended_supported: boolean;
}

export type CareOutcomeCode = 'safe' | 'no_answer' | 'referred';

export interface CareVisit {
  id: number;
  no: string;
  state: 'pending' | 'assigned' | 'processing' | 'done';
  label: string;
  outcome: string | null;
  outcome_code: CareOutcomeCode | null;
  handoff: string | null;
  created_at: string;
  accepted_at: string | null;
  arrived_at: string | null;
  replied_at: string | null;
  ack_seconds: number | null;
  arrive_seconds: number | null;
  complete_seconds: number | null;
  backfilled: boolean;
  waiting: boolean;
  duty_phone: string | null;
}

export interface CareSummaryBrief {
  text: string;
  local_compute: boolean;
  updated_at: string | null;
}

export interface CareMedicationItem {
  slot: string;
  name?: string;
  done: boolean;
  at?: string | null;
}

export interface CareMedicationSummary {
  total: number;
  completed: number;
  items: CareMedicationItem[];
  updated_at: string | null;
}

export interface CareChronicSummary {
  level: 'stable' | 'fluctuating' | 'attention' | 'empty';
  label: string;
  days: number;
  count: number;
  bp_summary: string | null;
  glucose_summary: string | null;
  updated_at: string | null;
}

export interface CareSecuritySummary {
  level: 'normal' | 'warning' | 'alert';
  label: string;
  detail: string | null;
  updated_at: string | null;
}

export interface CareHomeData extends PilotMeta {
  me: { name: string; checkin: CareCheckin; contacts: CarePerson[] } | null;
  guarded: CarePerson[];
  checkin: CareCheckin | null;
  summary_brief: CareSummaryBrief | null;
  medication: CareMedicationSummary | null;
  chronic_summary: CareChronicSummary | null;
  security_summary: CareSecuritySummary | null;
  visits: CareVisit[];
}

export interface CareAccess {
  id: number;
  at: string;
  kind: string;
  actor: string;
  reference: string;
}

export interface CareAccessPage {
  items: CareAccess[];
  next: number | null;
}

type RawRecord = Record<string, unknown>;

function diffSec(fromIso: string | null, toIso: string | null): number | null {
  if (!fromIso || !toIso) return null;
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 1000);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '';
  if (seconds < 60) return `${seconds}秒`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (mins < 60) return rem > 0 ? `${mins}分${rem}秒` : `${mins}分钟`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}小时${remMins}分` : `${hours}小时`;
}

function inferOutcomeCode(rawCode: unknown, outcomeLabel: string | null): CareOutcomeCode | null {
  if (rawCode === 'safe' || rawCode === 'no_answer' || rawCode === 'referred') return rawCode;
  if (!outcomeLabel) return null;
  if (outcomeLabel.includes('平安')) return 'safe';
  if (outcomeLabel.includes('无人应答') || outcomeLabel.includes('未核实')) return 'no_answer';
  if (outcomeLabel.includes('异常') || outcomeLabel.includes('应急')) return 'referred';
  return null;
}

export function normalizePerson(raw: RawRecord): CarePerson {
  const medRate = Boolean(raw.medication_rate);
  const extended =
    'medication_rate' in raw || 'medication_name' in raw || 'chronic' in raw || 'security' in raw || 'checkin' in raw;
  return {
    id: Number(raw.id ?? 0),
    name: String(raw.name ?? ''),
    house: typeof raw.house === 'string' ? raw.house : undefined,
    relation: typeof raw.relation === 'string' ? raw.relation : undefined,
    view_checkin: Boolean(raw.view_checkin ?? raw.checkin),
    request_visit: Boolean(raw.request_visit ?? raw.visit_apply),
    medication_rate: medRate,
    medication_name: Boolean(medRate && raw.medication_name),
    chronic: Boolean(raw.chronic),
    security: Boolean(raw.security),
    extended_supported: extended,
  };
}

export function normalizeVisit(raw: RawRecord): CareVisit {
  const created_at = String(raw.created_at ?? '');
  const accepted_at = typeof raw.accepted_at === 'string' ? raw.accepted_at : null;
  const arrived_at = typeof raw.arrived_at === 'string' ? raw.arrived_at : null;
  const replied_at = typeof raw.replied_at === 'string' ? raw.replied_at : null;
  const outcome = typeof raw.outcome === 'string' && raw.outcome ? raw.outcome : null;
  return {
    id: Number(raw.id ?? 0),
    no: String(raw.no ?? ''),
    state: (raw.state as CareVisit['state']) ?? 'pending',
    label: String(raw.label ?? '待接单'),
    outcome,
    outcome_code: inferOutcomeCode(raw.outcome_code, outcome),
    handoff: typeof raw.handoff === 'string' && raw.handoff ? raw.handoff : null,
    created_at,
    accepted_at,
    arrived_at,
    replied_at,
    ack_seconds: typeof raw.ack_seconds === 'number' ? raw.ack_seconds : diffSec(created_at, accepted_at),
    arrive_seconds: typeof raw.arrive_seconds === 'number' ? raw.arrive_seconds : diffSec(accepted_at, arrived_at),
    complete_seconds: typeof raw.complete_seconds === 'number' ? raw.complete_seconds : diffSec(arrived_at, replied_at),
    backfilled: Boolean(raw.backfilled),
    waiting: Boolean(raw.waiting),
    duty_phone: typeof raw.duty_phone === 'string' && raw.duty_phone ? raw.duty_phone : null,
  };
}

function normalizeBrief(raw: unknown, topLocalCompute: unknown): CareSummaryBrief | null {
  if (typeof raw === 'string' && raw.trim()) {
    return {
      text: raw.trim(),
      local_compute: topLocalCompute !== false,
      updated_at: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as RawRecord;
    const text = String(obj.text ?? obj.summary ?? obj.brief ?? '').trim();
    if (!text) return null;
    return {
      text,
      local_compute: obj.local_compute !== false && topLocalCompute !== false,
      updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : null,
    };
  }
  return null;
}

function normalizeMedication(raw: unknown, allowDrugName: boolean): CareMedicationSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as RawRecord;
  const total = Number(obj.total ?? obj.planned ?? 0);
  const completed = Number(obj.completed ?? obj.done ?? 0);
  const rawItems = Array.isArray(obj.items) ? (obj.items as RawRecord[]) : [];
  const items: CareMedicationItem[] = rawItems.map((it) => ({
    slot: String(it.slot ?? it.time ?? '今日用药'),
    // 防御性裁剪：未开启 medication_name 时在接口归一化边界直接剥离药名
    ...(allowDrugName && typeof it.name === 'string' && it.name ? { name: it.name } : {}),
    done: Boolean(it.done ?? it.completed ?? it.taken),
    at: typeof it.at === 'string' ? it.at : null,
  }));
  return {
    total: Math.max(0, total),
    completed: Math.max(0, Math.min(total || completed, completed)),
    items,
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : null,
  };
}

function normalizeChronic(raw: unknown): CareChronicSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as RawRecord;
  const rawLevel = String(obj.level ?? obj.state ?? 'stable');
  const level: CareChronicSummary['level'] =
    rawLevel === 'fluctuating' || rawLevel === 'warning'
      ? 'fluctuating'
      : rawLevel === 'attention' || rawLevel === 'alert' || rawLevel === 'high'
        ? 'attention'
        : rawLevel === 'empty' || rawLevel === 'none'
          ? 'empty'
          : 'stable';
  const defaultLabels: Record<CareChronicSummary['level'], string> = {
    stable: '近 7 日整体平稳',
    fluctuating: '近 7 日轻度波动',
    attention: '近 7 日数值需关注',
    empty: '近 7 日暂无测量记录',
  };
  return {
    level,
    label: typeof obj.label === 'string' && obj.label ? obj.label : defaultLabels[level],
    days: Number(obj.days ?? 7),
    count: Number(obj.count ?? obj.readings_count ?? 0),
    bp_summary: typeof obj.bp_summary === 'string' ? obj.bp_summary : null,
    glucose_summary: typeof obj.glucose_summary === 'string' ? obj.glucose_summary : null,
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : null,
  };
}

function normalizeSecurity(raw: unknown): CareSecuritySummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as RawRecord;
  const rawLevel = String(obj.level ?? obj.state ?? 'normal');
  const level: CareSecuritySummary['level'] =
    rawLevel === 'alert' || rawLevel === 'danger'
      ? 'alert'
      : rawLevel === 'warning' || rawLevel === 'abnormal'
        ? 'warning'
        : 'normal';
  const defaultLabels: Record<CareSecuritySummary['level'], string> = {
    normal: '今日居家安防正常',
    warning: '有居家安防提醒',
    alert: '发现居家安防异常',
  };
  return {
    level,
    label: typeof obj.label === 'string' && obj.label ? obj.label : defaultLabels[level],
    detail: typeof obj.detail === 'string' ? obj.detail : null,
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : null,
  };
}

function normalizeHome(raw: RawRecord, focusId?: number): CareHomeData {
  const meRaw = raw.me && typeof raw.me === 'object' ? (raw.me as RawRecord) : null;
  const guarded = Array.isArray(raw.guarded) ? (raw.guarded as RawRecord[]).map(normalizePerson) : [];
  const activePerson =
    (focusId !== undefined ? guarded.find((p) => p.id === focusId) : undefined) ?? guarded[0] ?? null;
  const allowMedRate = Boolean(activePerson?.medication_rate);
  const allowMedName = Boolean(activePerson?.medication_rate && activePerson?.medication_name);
  const allowChronic = Boolean(activePerson?.chronic);
  const allowSecurity = Boolean(activePerson?.security);

  return {
    pilot_enabled: typeof raw.pilot_enabled === 'boolean' ? raw.pilot_enabled : undefined,
    service_hours: typeof raw.service_hours === 'string' ? raw.service_hours : undefined,
    duty_phone: typeof raw.duty_phone === 'string' ? raw.duty_phone : undefined,
    me: meRaw
      ? {
          name: String(meRaw.name ?? ''),
          checkin: meRaw.checkin as CareCheckin,
          contacts: Array.isArray(meRaw.contacts) ? (meRaw.contacts as RawRecord[]).map(normalizePerson) : [],
        }
      : null,
    guarded,
    checkin: activePerson?.view_checkin && raw.checkin ? (raw.checkin as CareCheckin) : null,
    summary_brief: normalizeBrief(raw.summary_brief, raw.local_compute),
    medication: allowMedRate ? normalizeMedication(raw.medication ?? raw.medication_summary, allowMedName) : null,
    chronic_summary: allowChronic ? normalizeChronic(raw.chronic_summary ?? raw.chronic) : null,
    security_summary: allowSecurity ? normalizeSecurity(raw.security_summary ?? raw.security) : null,
    visits: Array.isArray(raw.visits) ? (raw.visits as RawRecord[]).map(normalizeVisit) : [],
  };
}

export const getCareHome = async (signal: AbortSignal): Promise<CareHomeData> => {
  const raw = await api<RawRecord>(`${API}/home`, { signal });
  return normalizeHome(raw);
};

export const getGuarded = async (id: number, signal: AbortSignal): Promise<CareHomeData> => {
  const raw = await api<RawRecord>(`${API}/home?focus=${id}`, { signal });
  return normalizeHome(raw, id);
};

export const reportCareCheckin = () => api<CareCheckin>(`${API}/checkin`, { method: 'POST' });

export async function patchCareGrant(
  id: number,
  patch: Partial<Record<CareScope, boolean>>,
): Promise<{ person: CarePerson; raw: RawRecord }> {
  const payload: Record<string, boolean> = {};
  if (patch.view_checkin !== undefined) {
    payload.view_checkin = patch.view_checkin;
    payload.checkin = patch.view_checkin;
  }
  if (patch.request_visit !== undefined) {
    payload.request_visit = patch.request_visit;
    payload.visit_apply = patch.request_visit;
  }
  if (patch.medication_rate !== undefined) {
    payload.medication_rate = patch.medication_rate;
    if (!patch.medication_rate) payload.medication_name = false;
  }
  if (patch.medication_name !== undefined && patch.medication_rate !== false) {
    payload.medication_name = patch.medication_name;
  }
  if (patch.chronic !== undefined) payload.chronic = patch.chronic;
  if (patch.security !== undefined) payload.security = patch.security;

  const raw = await api<RawRecord>(`${API}/grants/${id}`, { method: 'PATCH', json: payload });
  return { person: normalizePerson(raw), raw };
}

export const setCareScope = async (id: number, scope: CareScope, on: boolean): Promise<CarePerson> => {
  const { person } = await patchCareGrant(id, { [scope]: on });
  return person;
};

export const askVisit = async (id: number, request_key: string, explanation: string) => {
  const raw = await api<{ visit: RawRecord; merged: boolean }>(`${API}/elders/${id}/visits`, {
    method: 'POST',
    json: { request_key, explanation },
  });
  return { visit: normalizeVisit(raw.visit), merged: Boolean(raw.merged) };
};

export const getCareVisit = async (id: string, signal: AbortSignal): Promise<CareVisit> => {
  const raw = await api<RawRecord>(`${API}/visits/${id}`, { signal });
  return normalizeVisit(raw);
};

export const getCareAccess = (before: number | null, signal: AbortSignal) =>
  api<CareAccessPage>(`${API}/access${before ? `?before=${before}` : ''}`, { signal });
