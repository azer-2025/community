import { api, kidsTokenStore, tokenStore } from '../../api/client';
import type { Overview } from '../chronic/api';

export interface HealthArchive {
  birth_date: string | null;
  sex: string;
  sex_name: string;
  height_cm: number | null;
  weight_kg: number | null;
  bmi: number | null;
  blood_type: string;
  blood_type_name: string;
  allergies: string;
  conditions: string;
  medications: string;
  emergency_contact: string;
  note: string;
  updated_at: string;
}

export interface MemberArchive extends HealthArchive {
  id: number;
  name: string;
  relation: string;
}

export interface ArchivePayload {
  birth_date: string | null;
  sex: string;
  height_cm: number | null;
  weight_kg: number | null;
  blood_type: string;
  allergies: string;
  conditions: string;
  medications: string;
  emergency_contact: string;
  note: string;
}

export interface MemberPayload extends ArchivePayload {
  name: string;
  relation: string;
}

export const RELATIONS = ['妈妈', '爸爸', '配偶', '子女', '爷爷', '奶奶', '外公', '外婆', '其他'] as const;

export const BASE = '/s/health-archive/';
export const SAMPLE_PATH = `${BASE}sample/`;
export const isArchiveLoopback = () => ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
const ARCHIVE = '/api/health-archive';
const OVERVIEW = '/api/chronic/overview';
const readOnly = { cache: 'no-store', redirect: 'error', mode: 'same-origin' } as const;

export type ArchiveView =
  | { source: 'archive'; archive: HealthArchive | null }
  | { source: 'local'; overview: Pick<Overview, 'latest' | 'next_followup'> | null };

// 旧版本没有档案表。只在回环地址核实服务能力，不把真实档案接口的 404、拒绝访问或网络故障当成缺功能。
// 不拿居民令牌探测；通用 api() 收到 404 会清理其他服务的敏感草稿。
async function legacyLocal() {
  if (!isArchiveLoopback()) return false;
  try {
    const res = await fetch('/openapi.json', {
      ...readOnly,
      credentials: 'omit',
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return false;
    const { paths } = await res.json();
    return !!paths?.[OVERVIEW]?.get && !(ARCHIVE in paths);
  } catch {
    return false;
  }
}

export async function loadArchive(chronicEnabled: boolean): Promise<ArchiveView> {
  const owner = tokenStore.get();
  const sameSession = () => {
    if (!owner || tokenStore.get() !== owner || kidsTokenStore.get()) throw new Error('请重新登录后再查看');
  };
  sameSession();
  const local = await legacyLocal();
  sameSession();
  if (local) {
    if (!chronicEnabled) return { source: 'local', overview: null };
    // 只取当前登录居民；绝不透传地址栏中的 p、resident_id 或上次选中的家人。
    const data = await api<Overview>(OVERVIEW, readOnly);
    sameSession();
    if (data?.person?.me !== true || !data.latest) throw new Error('无法确认本人记录，请重试');
    return { source: 'local', overview: { latest: data.latest, next_followup: data.next_followup } };
  }
  const data = await api<{ archive: HealthArchive | null }>(ARCHIVE, readOnly);
  sameSession();
  if (!data || data.archive === undefined) throw new Error('档案未能加载，请重试');
  return { source: 'archive', archive: data.archive };
}

export async function saveSelfArchive(body: ArchivePayload): Promise<HealthArchive> {
  const data = await api<{ archive: HealthArchive }>(ARCHIVE, { method: 'PUT', json: body });
  return data.archive;
}

export async function listMembers(): Promise<MemberArchive[]> {
  try {
    const data = await api<{ members: MemberArchive[] }>(`${ARCHIVE}/members`, readOnly);
    return data.members ?? [];
  } catch {
    return [];
  }
}

export async function createMember(body: MemberPayload): Promise<MemberArchive> {
  const data = await api<{ member: MemberArchive }>(`${ARCHIVE}/members`, { method: 'POST', json: body });
  return data.member;
}

export async function updateMember(id: number, body: MemberPayload): Promise<MemberArchive> {
  const data = await api<{ member: MemberArchive }>(`${ARCHIVE}/members/${id}`, { method: 'PUT', json: body });
  return data.member;
}

export async function deleteMember(id: number): Promise<void> {
  await api<{ ok: boolean }>(`${ARCHIVE}/members/${id}`, { method: 'DELETE' });
}
