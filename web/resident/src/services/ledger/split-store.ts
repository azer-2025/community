import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { today } from './api';

/**
 * 分账配色板（1:1 复刻参考图比例条）：
 * 柔和薰衣草紫、明快暖黄、雾感梅子棕、中性冷灰，以及多成员扩展色。
 */
export const SPLIT_COLORS = [
  '#C47DF5',
  '#F5D01A',
  '#8B6D73',
  '#A1A1AA',
  '#60A5FA',
  '#34D399',
  '#FB923C',
  '#F472B6',
] as const;

export const AVATAR_TONES = [
  { bg: '#E7E0F6', fg: '#5B3A9E' },
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#E8DCE0', fg: '#623B46' },
  { bg: '#E5E7EB', fg: '#374151' },
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#D6F3E7', fg: '#0F6B46' },
  { bg: '#FCE4D4', fg: '#A83F0E' },
  { bg: '#FADCEB', fg: '#9D225C' },
] as const;

export type SplitMode = 'equal' | 'amount' | 'shares';

export interface SplitPerson {
  id: string;
  name: string;
  handle: string;
  toneIdx: number;
  isMe?: boolean;
}

export interface SplitRecord {
  id: string;
  entryId?: number;
  title: string;
  date: string;
  note: string;
  totalFen: number;
  payerId: string;
  mode: SplitMode;
  memberIds: string[];
  /** 按金额模式：personId -> 金额（分） */
  amountsFen: Record<string, number>;
  /** 按份数模式：personId -> 份数（>= 1） */
  shares: Record<string, number>;
  /** 已结清的成员 ID */
  paidIds: string[];
  updatedAt: number;
}

export const DEFAULT_PEOPLE: SplitPerson[] = [
  { id: 'me', name: '我', handle: '已垫付账单', toneIdx: 0, isMe: true },
  { id: 'mom', name: '妈妈', handle: '@mama', toneIdx: 1 },
  { id: 'dad', name: '爸爸', handle: '@baba', toneIdx: 2 },
  { id: 'sis', name: '姐姐', handle: '@jiejie', toneIdx: 3 },
  { id: 'bro', name: '小明', handle: '@xiaoming', toneIdx: 4 },
];

const SPLITS_STORE = 'hys-ledger-splits-v1';
const PEOPLE_STORE = 'hys-ledger-people-v1';
const ACTIVE_MEMBERS_STORE = 'hys-ledger-active-members-v1';
const STORE_EVENT = 'hys-ledger-split-change';

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadPeople(): SplitPerson[] {
  const custom = safeParse<SplitPerson[]>(localStorage.getItem(PEOPLE_STORE), []);
  const map = new Map<string, SplitPerson>();
  for (const p of DEFAULT_PEOPLE) map.set(p.id, p);
  for (const p of custom) {
    if (p?.id && p?.name) map.set(p.id, p);
  }
  return Array.from(map.values());
}

export function saveCustomPerson(person: SplitPerson): SplitPerson[] {
  const current = safeParse<SplitPerson[]>(localStorage.getItem(PEOPLE_STORE), []);
  const next = [...current.filter((p) => p.id !== person.id), person];
  try {
    localStorage.setItem(PEOPLE_STORE, JSON.stringify(next));
  } catch {
    // 忽略存储空间不足
  }
  window.dispatchEvent(new Event(STORE_EVENT));
  return loadPeople();
}

export function loadActiveMemberIds(): string[] {
  const ids = safeParse<string[]>(localStorage.getItem(ACTIVE_MEMBERS_STORE), ['me', 'mom', 'dad', 'sis']);
  return ids.length > 0 ? ids : ['me'];
}

export function saveActiveMemberIds(ids: string[]): void {
  try {
    localStorage.setItem(ACTIVE_MEMBERS_STORE, JSON.stringify(ids));
  } catch {
    // 忽略存储限制
  }
  window.dispatchEvent(new Event(STORE_EVENT));
}

export function createDefaultSplit(overrides?: Partial<SplitRecord>): SplitRecord {
  const memberIds = overrides?.memberIds?.length ? overrides.memberIds : ['me', 'mom', 'dad', 'sis'];
  const totalFen = overrides?.totalFen ?? 18640;
  const payerId = overrides?.payerId ?? memberIds[0] ?? 'me';
  const equalMap = computeEqualFen(totalFen, memberIds);
  const sharesMap: Record<string, number> = {};
  for (const id of memberIds) sharesMap[id] = 1;
  return {
    id: overrides?.id ?? 'default',
    entryId: overrides?.entryId,
    title: overrides?.title ?? '周末家庭聚餐',
    date: overrides?.date ?? today(),
    note: overrides?.note ?? '菜品很不错，谢谢大家！',
    totalFen,
    payerId,
    mode: overrides?.mode ?? 'equal',
    memberIds,
    amountsFen: overrides?.amountsFen ?? equalMap,
    shares: overrides?.shares ?? sharesMap,
    paidIds: overrides?.paidIds ?? [payerId],
    updatedAt: Date.now(),
  };
}

export function loadSplits(): SplitRecord[] {
  return safeParse<SplitRecord[]>(localStorage.getItem(SPLITS_STORE), []);
}

export function getSplitById(id: string): SplitRecord | undefined {
  return loadSplits().find((s) => s.id === id);
}

export function getSplitByEntryId(entryId: number): SplitRecord | undefined {
  return loadSplits().find((s) => s.entryId === entryId);
}

export function upsertSplit(record: SplitRecord): void {
  const all = loadSplits();
  const next = [{ ...record, updatedAt: Date.now() }, ...all.filter((s) => s.id !== record.id)].slice(0, 40);
  try {
    localStorage.setItem(SPLITS_STORE, JSON.stringify(next));
  } catch {
    // 忽略存储限制
  }
  window.dispatchEvent(new Event(STORE_EVENT));
}

export function deleteSplit(id: string): void {
  const next = loadSplits().filter((s) => s.id !== id);
  try {
    localStorage.setItem(SPLITS_STORE, JSON.stringify(next));
  } catch {
    // 忽略存储限制
  }
  window.dispatchEvent(new Event(STORE_EVENT));
}

/** 精确按分平摊（余数依次分配给前几位，保证合计严格等于 totalFen） */
export function computeEqualFen(totalFen: number, memberIds: string[]): Record<string, number> {
  const res: Record<string, number> = {};
  const n = memberIds.length;
  if (n === 0) return res;
  const base = Math.floor(totalFen / n);
  const rem = totalFen - base * n;
  memberIds.forEach((id, idx) => {
    res[id] = base + (idx < rem ? 1 : 0);
  });
  return res;
}

/** 精确按份数分摊（余数依次分配给前几位） */
export function computeSharesFen(
  totalFen: number,
  memberIds: string[],
  shares: Record<string, number>,
): { map: Record<string, number>; totalShares: number } {
  const map: Record<string, number> = {};
  const weights = memberIds.map((id) => Math.max(1, Math.round(shares[id] ?? 1)));
  const totalShares = weights.reduce((a, b) => a + b, 0);
  if (totalShares === 0) return { map, totalShares: 0 };
  let assigned = 0;
  memberIds.forEach((id, idx) => {
    const val = Math.floor((totalFen * weights[idx]) / totalShares);
    map[id] = val;
    assigned += val;
  });
  const rem = totalFen - assigned;
  for (let i = 0; i < rem; i++) {
    map[memberIds[i % memberIds.length]] += 1;
  }
  return { map, totalShares };
}

/** 格式化为固定两位小数（如 186.40），对齐参考图数字质感 */
export function formatFenFixed(fen: number): string {
  const abs = Math.abs(fen) / 100;
  const str = abs.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return fen < 0 ? `-${str}` : str;
}

/** 解析元输入文本为分（非负） */
export function parseYuanToFen(raw: string): number {
  const cleaned = raw.replace(/[^\d.]/g, '');
  if (!cleaned) return 0;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(99_999_999, Math.round(num * 100));
}

export function splitColorAt(index: number): string {
  return SPLIT_COLORS[index % SPLIT_COLORS.length];
}

export function avatarToneAt(index: number) {
  return AVATAR_TONES[index % AVATAR_TONES.length];
}

export function initialChar(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '家';
  return trimmed.slice(0, 1).toUpperCase();
}

export function modeLabel(mode: SplitMode): string {
  if (mode === 'equal') return '平摊';
  if (mode === 'amount') return '按金额';
  return '按份数';
}

export function shortDateLabel(day: string): string {
  if (day === today()) return '今天';
  const parts = day.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return day;
  return `${parts[1]}月${parts[2]}日`;
}

/** 同步 household 绑定家人 + 本地自定义成员 */
export function useSplitPeople() {
  const [people, setPeople] = useState<SplitPerson[]>(() => loadPeople());

  const refresh = useCallback(() => {
    setPeople(loadPeople());
  }, []);

  useEffect(() => {
    window.addEventListener(STORE_EVENT, refresh);
    return () => window.removeEventListener(STORE_EVENT, refresh);
  }, [refresh]);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.allSettled([
      api<{ name?: string }>('/api/resident/me', { signal: ctrl.signal }),
      api<{ items?: { id: string; name: string | null; state: string }[] }>('/api/resident/family', {
        signal: ctrl.signal,
      }),
    ]).then(([meRes, famRes]) => {
      if (ctrl.signal.aborted) return;
      const base = new Map<string, SplitPerson>();
      for (const p of loadPeople()) base.set(p.id, p);

      if (meRes.status === 'fulfilled' && meRes.value?.name) {
        const prevMe = base.get('me');
        base.set('me', {
          id: 'me',
          name: '我',
          handle: `${meRes.value.name} · 已垫付`,
          toneIdx: prevMe?.toneIdx ?? 0,
          isMe: true,
        });
      }
      if (famRes.status === 'fulfilled' && Array.isArray(famRes.value?.items)) {
        let idx = base.size;
        for (const item of famRes.value.items) {
          if (item.state === 'active' && item.name) {
            const fid = `fam-${item.id}`;
            if (!base.has(fid)) {
              base.set(fid, {
                id: fid,
                name: item.name,
                handle: '@家人',
                toneIdx: idx % AVATAR_TONES.length,
              });
              idx += 1;
            }
          }
        }
      }
      setPeople(Array.from(base.values()));
    });
    return () => ctrl.abort();
  }, []);

  const addCustom = useCallback((name: string) => {
    const clean = name.trim();
    if (!clean) return null;
    const all = loadPeople();
    const existing = all.find((p) => p.name === clean);
    if (existing) return existing;
    const created: SplitPerson = {
      id: `p-${Date.now().toString(36)}`,
      name: clean,
      handle: `@${clean}`,
      toneIdx: all.length % AVATAR_TONES.length,
    };
    const next = saveCustomPerson(created);
    setPeople(next);
    return created;
  }, []);

  return { people, addCustom };
}

export function useSplitRecords() {
  const [splits, setSplits] = useState<SplitRecord[]>(() => loadSplits());
  useEffect(() => {
    const sync = () => setSplits(loadSplits());
    window.addEventListener(STORE_EVENT, sync);
    return () => window.removeEventListener(STORE_EVENT, sync);
  }, []);
  return splits;
}
