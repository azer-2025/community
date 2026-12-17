import { useCallback, useEffect, useState } from 'react';
import type { Entry, Kind, Month } from './api';

export interface CustomCategory {
  id: string;
  kind: Kind;
  name: string;
  emoji: string;
}

export interface MonthCategoryRow {
  category: string;
  name: string;
  fen: number;
  percent: number;
  last_fen: number;
}

export const CUSTOM_CAT_EMOJIS = [
  '☕',
  '🐾',
  '💄',
  '🏋️',
  '🎮',
  '📚',
  '✈️',
  '🎂',
  '💐',
  '👶',
  '🪴',
  '🧹',
  '🍺',
  '🎧',
  '🛍️',
  '🔧',
] as const;

const CATS_STORE = 'hys-ledger-custom-cats-v1';
const ENTRY_MAP_STORE = 'hys-ledger-entry-custom-cat-v1';
const CAT_EVENT = 'hys-ledger-custom-cat-change';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略隐私模式或配额限制
  }
  window.dispatchEvent(new Event(CAT_EVENT));
}

export function loadCustomCategories(): CustomCategory[] {
  const list = readJson<CustomCategory[]>(CATS_STORE, []);
  return Array.isArray(list)
    ? list.filter((c) => c?.id && c?.name && (c.kind === 'expense' || c.kind === 'income'))
    : [];
}

export function addCustomCategory(kind: Kind, name: string, emoji: string): CustomCategory | null {
  const clean = name.trim().slice(0, 10);
  if (!clean) return null;
  const all = loadCustomCategories();
  const exists = all.find((c) => c.kind === kind && c.name === clean);
  if (exists) return exists;
  const created: CustomCategory = {
    id: `custom:${Date.now().toString(36)}`,
    kind,
    name: clean,
    emoji: emoji || '🏷️',
  };
  writeJson(CATS_STORE, [...all, created]);
  return created;
}

export function removeCustomCategory(id: string): void {
  const all = loadCustomCategories().filter((c) => c.id !== id);
  writeJson(CATS_STORE, all);
}

export function isCustomCategoryId(id: string): boolean {
  return id.startsWith('custom:');
}

/** 绑定某条后端账目 ID 到用户自定义分类（后端字段存 other / other_income 兜底） */
export function setEntryCustomCategory(entryId: number, cat: CustomCategory | null): void {
  const map = readJson<Record<string, CustomCategory>>(ENTRY_MAP_STORE, {});
  const key = String(entryId);
  if (cat) map[key] = cat;
  else delete map[key];
  writeJson(ENTRY_MAP_STORE, map);
}

export function getEntryCustomCategory(entryId: number): CustomCategory | undefined {
  const map = readJson<Record<string, CustomCategory>>(ENTRY_MAP_STORE, {});
  return map[String(entryId)];
}

export function getEntryCategoryKey(e: Entry): string {
  const raw = (e as unknown as { category?: string }).category;
  return typeof raw === 'string' && raw ? raw : e.kind === 'income' ? 'other_income' : 'other';
}

export function getEntryCategoryName(e: Entry): string {
  const raw = (e as unknown as { category_name?: string }).category_name;
  return typeof raw === 'string' && raw ? raw : e.kind === 'income' ? '其他收入' : '其他';
}

export function getEntryNetFen(e: Entry): number {
  const pay = (e as unknown as { payment?: { net_fen?: number } | null }).payment;
  return typeof pay?.net_fen === 'number' ? pay.net_fen : e.amount_fen;
}

export function resolveEntryCategory(e: Entry): {
  category: string;
  name: string;
  emoji?: string;
  isCustom: boolean;
} {
  const custom = getEntryCustomCategory(e.id);
  if (custom) {
    return { category: custom.id, name: custom.name, emoji: custom.emoji, isCustom: true };
  }
  return { category: getEntryCategoryKey(e), name: getEntryCategoryName(e), isCustom: false };
}

/** 合并本月汇总分类与自定义分类（兼容无 sum.categories 的 origin/main 接口） */
export function mergeMonthCategories(sum: Month, entries: Entry[] | null | undefined): MonthCategoryRow[] {
  const baseCats = (sum as unknown as { categories?: MonthCategoryRow[] }).categories;
  const totalExpense = Math.max(1, sum.expense_fen);

  if (!Array.isArray(baseCats)) {
    if (!entries?.length) return [];
    const grouped = new Map<string, { name: string; fen: number }>();
    for (const e of entries) {
      if (e.kind !== 'expense') continue;
      const cat = resolveEntryCategory(e);
      const amt = getEntryNetFen(e);
      const prev = grouped.get(cat.category);
      grouped.set(cat.category, { name: cat.name, fen: (prev?.fen ?? 0) + amt });
    }
    return Array.from(grouped.entries())
      .filter(([, v]) => v.fen > 0)
      .map(([category, v]) => ({
        category,
        name: v.name,
        fen: v.fen,
        percent: Math.round((v.fen / totalExpense) * 100),
        last_fen: 0,
      }))
      .sort((a, b) => b.fen - a.fen);
  }

  if (!entries?.length) return baseCats;
  const customTotals = new Map<string, { name: string; fen: number }>();
  let deductedFromOther = 0;

  for (const e of entries) {
    if (e.kind !== 'expense') continue;
    const custom = getEntryCustomCategory(e.id);
    if (!custom) continue;
    const amt = getEntryNetFen(e);
    const prev = customTotals.get(custom.id);
    customTotals.set(custom.id, { name: custom.name, fen: (prev?.fen ?? 0) + amt });
    if (getEntryCategoryKey(e) === 'other') deductedFromOther += amt;
  }

  if (customTotals.size === 0) return baseCats;

  const next: MonthCategoryRow[] = [];
  for (const c of baseCats) {
    if (c.category === 'other') {
      const rem = Math.max(0, c.fen - deductedFromOther);
      if (rem > 0) {
        next.push({ ...c, fen: rem, percent: Math.round((rem / totalExpense) * 100) });
      }
    } else {
      next.push(c);
    }
  }
  for (const [id, info] of customTotals) {
    next.push({
      category: id,
      name: info.name,
      fen: info.fen,
      percent: Math.round((info.fen / totalExpense) * 100),
      last_fen: 0,
    });
  }
  return next.sort((a, b) => b.fen - a.fen);
}

export function useCustomCategories(kind?: Kind) {
  const [all, setAll] = useState<CustomCategory[]>(() => loadCustomCategories());
  const sync = useCallback(() => setAll(loadCustomCategories()), []);
  useEffect(() => {
    window.addEventListener(CAT_EVENT, sync);
    return () => window.removeEventListener(CAT_EVENT, sync);
  }, [sync]);

  const items = kind ? all.filter((c) => c.kind === kind) : all;
  return { items, all };
}
