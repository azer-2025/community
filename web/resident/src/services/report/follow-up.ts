type Metric = { name: string; unit: string; value: string; range: string };
type DatedReport = { id: number; kind: string; report_date: string | null };
const clean = (value: string) => value.normalize('NFKC').trim();
const measuredKey = (item: Metric) =>
  clean(item.name) && clean(item.unit) ? JSON.stringify([clean(item.name), clean(item.unit)]) : '';

export function alignMetrics<T extends Metric>(current: T[], previous: T[]) {
  const index = (source: T[]) => {
    const map = new Map<string, T | null>();
    for (const item of source) {
      const key = measuredKey(item);
      if (key) map.set(key, map.has(key) ? null : item);
    }
    return map;
  };
  const earlier = index(previous);
  return [...index(current)].flatMap(([key, item]) => {
    const old = earlier.get(key);
    return item && old ? [{ item, old, key }] : [];
  });
}

export function previousReports<T extends DatedReport>(current: DatedReport, saved: T[]): T[] {
  const day = current.report_date;
  if (!day) return [];
  return saved
    .filter(
      (item) => item.id !== current.id && item.kind === current.kind && !!item.report_date && item.report_date < day,
    )
    .sort((a, b) => (b.report_date ?? '').localeCompare(a.report_date ?? ''));
}

export function validCalendarDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

export function calendarText(day: string, uid: string, now = new Date()) {
  if (!validCalendarDay(day) || !/^[a-z0-9-]{1,80}$/i.test(uid)) throw new Error('日期无效');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Community//Resident reminder//CN',
    'BEGIN:VEVENT',
    `UID:${uid}@community.local`,
    `DTSTAMP:${now
      .toISOString()
      .replace(/[:-]/g, '')
      .replace(/\.\d{3}Z$/, 'Z')}`,
    `DTSTART;VALUE=DATE:${day.replace(/-/g, '')}`,
    'SUMMARY:个人待办',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
