import type { Notice } from './api';

const NOTICE_PINS_STORE = 'hys-gov-notice-pins-v1';

export type CardVariant = 'hero' | 'activity' | 'alert' | 'standard';

export function readPinnedIds(): number[] {
  try {
    const raw = localStorage.getItem(NOTICE_PINS_STORE);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is number => typeof x === 'number');
  } catch {
    return [];
  }
}

export function writePinnedIds(ids: number[]) {
  try {
    localStorage.setItem(NOTICE_PINS_STORE, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore storage errors
  }
}

export function isAlertNotice(n: Notice): 'urgent' | 'warn' | null {
  const text = `${n.title} ${n.summary}`;
  if (/停水|停电|停气|紧急|抢修|断网|消防演练/u.test(text)) return 'urgent';
  if (/维修|电梯|施工|消杀|检修|封路|整改|清洗|暂停|调整/u.test(text)) return 'warn';
  return null;
}

export function classifyNotice(n: Notice): CardVariant {
  if (n.kind === 'activity') return 'activity';
  if (n.pinned) return 'hero';
  if (isAlertNotice(n)) return 'alert';
  return 'standard';
}

export function splitBullets(text: string, max = 3): string[] {
  if (!text) return [];
  return text
    .split(/[。！？；;\n]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, max);
}
