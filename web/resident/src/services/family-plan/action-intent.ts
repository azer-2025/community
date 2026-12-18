import { requestId } from './action-api';
import { inferCategory, inferTitle, PLAN_SCENARIOS, type PlanCategory } from './scenarios';

const OFFSET = 8 * 3600_000;
const DAY = 24 * 3600_000;
const dayDate = (key: string) => new Date(`${key}T00:00:00Z`);
const encode = (date: Date) => date.toISOString().slice(0, 10);
export const cnNow = (now = Date.now()) => new Date(now + OFFSET).toISOString().slice(0, 16);
export const cnDay = (now = Date.now()) => cnNow(now).slice(0, 10);
export const shiftDay = (key: string, days: number) => encode(new Date(dayDate(key).getTime() + days * DAY));
export const weekStart = (key: string) => shiftDay(key, -((dayDate(key).getUTCDay() + 6) % 7));
export const weekdayIndex = (key: string) => (dayDate(key).getUTCDay() + 6) % 7;
export const fullDate = (key: string) => {
  const [year, month, date] = key.split('-').map(Number);
  return [year, '年', month, '月', date, '日'].join('');
};
export const shortDate = (key: string) => key.slice(5).replace('-', '/');
export function validDay(value: string | null | undefined): value is string {
  if (!value || !/^(20\d\d|2100)-\d{2}-\d{2}$/u.test(value)) return false;
  const date = dayDate(value);
  return Number.isFinite(date.getTime()) && encode(date) === value;
}
export const planDate = (iso: string) => (Number.isFinite(Date.parse(iso)) ? cnDay(Date.parse(iso)) : '');
export function prefillDay(day: string, now = Date.now()) {
  if (!validDay(day) || day < cnDay(now)) return '';
  const evening = `${day}T18:00`;
  if (evening > cnNow(now)) return evening;
  const nextMinute = cnNow(now + 60_000);
  return nextMinute.slice(0, 10) === day ? nextMinute : '';
}

export function inputSafeDay(now = Date.now()) {
  const today = cnDay(now);
  return prefillDay(today, now) ? today : shiftDay(today, 1);
}

const digits = '零一二三四五六七八九';
function asNumber(text = '') {
  const normal = text.replaceAll('两', '二').replaceAll('〇', '零');
  if (/^\d+$/u.test(normal)) return Number(normal);
  if (normal.includes('十')) {
    const [left, right] = normal.split('十');
    return (left ? digits.indexOf(left) : 1) * 10 + (right ? digits.indexOf(right) : 0);
  }
  return normal ? digits.indexOf(normal) : Number.NaN;
}
const pad = (value: number) => String(value).padStart(2, '0');

export const SCENARIOS = PLAN_SCENARIOS.map((s) => ({ name: s.name, phrase: s.phrase, id: s.id }));

export type Intent = {
  prompt: string;
  title: string;
  at: string;
  people?: number;
  defaultTime: boolean;
  category?: PlanCategory;
};
export function interpret(
  sentence: string,
  now = Date.now(),
  defaultDay?: string,
  chosenCategory?: PlanCategory,
): Intent {
  const text = sentence.trim().slice(0, 240);
  const t = text.normalize('NFKC');
  const current = cnDay(now);
  const exact = t.match(/(20\d{2}|2100)[年/-]\s*(\d{1,2})[月/-]\s*(\d{1,2})(?:日|号)?/u);
  const short = exact ? null : t.match(/(?:^|[^\d])(\d{1,2})月\s*(\d{1,2})(?:日|号)/u);
  let day = '';
  if (exact) day = [exact[1], pad(Number(exact[2])), pad(Number(exact[3]))].join('-');
  else if (short) day = [current.slice(0, 4), pad(Number(short[1])), pad(Number(short[2]))].join('-');
  else if (t.includes('后天')) day = shiftDay(current, 2);
  else if (t.includes('明天')) day = shiftDay(current, 1);
  else if (t.includes('今天') || t.includes('今晚')) day = current;
  else {
    const weekday = t.match(/(下|本|这)?(?:周|星期)([一二三四五六日天])/u);
    if (weekday) {
      const idx = '一二三四五六日'.indexOf(weekday[2].replace('天', '日'));
      const scoped = shiftDay(weekStart(current), idx + (weekday[1] === '下' ? 7 : 0));
      day = !weekday[1] && scoped < current ? shiftDay(scoped, 7) : scoped;
    } else if (t.includes('周末')) {
      const saturday = shiftDay(weekStart(current), 5);
      day = saturday < current ? shiftDay(saturday, 7) : saturday;
    }
  }

  if (!day && validDay(defaultDay)) day = defaultDay;

  const timeWords = t.replace(/(?:下|本|这)?(?:周|星期)[一二三四五六日天]/gu, ' ');
  const clock = timeWords.match(/(?:^|[^\d])(\d{1,2})\s*:\s*(\d{2})(?!\d)/u);
  const hourWords = clock
    ? null
    : timeWords.match(
        /([\d零〇一二两三四五六七八九十]{1,3})\s*[点時时]\s*(半|([\d零〇一二两三四五六七八九十]{1,3})\s*分)?/u,
      );
  const am = /凌晨|早上|上午|早晨/u.test(t);
  const pm = /下午|傍晚|晚上|晚饭|今晚|中午/u.test(t);
  let hour = asNumber(clock?.[1] ?? hourWords?.[1]);
  const minute = clock ? Number(clock[2]) : hourWords?.[2] === '半' ? 30 : hourWords?.[3] ? asNumber(hourWords[3]) : 0;
  let assumedPeriod = false;
  if (hour >= 1 && hour < 12 && pm && !am) hour += 12;
  else if (!clock && !am && !pm && hour >= 1 && hour <= 7) {
    hour += 12;
    assumedPeriod = true;
  } else if (hour === 12 && /凌晨/u.test(t)) hour = 0;
  else if (!clock && hour === 12 && /晚上|今晚/u.test(t)) hour = Number.NaN;

  const counted = t.match(/([\d零〇一二两三四五六七八九十]{1,3})\s*(?:个|位)?\s*人/u);
  const people = asNumber(counted?.[1]);
  const mentionedTime = !!clock || !!hourWords;
  const hasExplicitTime =
    Number.isInteger(hour) && hour >= 0 && hour <= 23 && Number.isInteger(minute) && minute >= 0 && minute <= 59;
  const maybe = validDay(day) && hasExplicitTime ? `${day}T${pad(hour)}:${pad(minute)}` : '';
  const future = maybe > cnNow(now);
  const category = chosenCategory ?? inferCategory(text);
  return {
    prompt: text,
    title: inferTitle(text, category),
    at: validDay(day) ? (future ? maybe : mentionedTime ? '' : prefillDay(day, now)) : '',
    people: people >= 1 && people <= 30 ? people : undefined,
    defaultTime: !!day && (!mentionedTime || assumedPeriod),
    category,
  };
}

// Private handoff survives route setup but is never placed in a URL or storage.
const handoffs = new Map<string, { token: string; expires: number; intent: Intent }>();
export function retainIntent(intent: Intent, token: string) {
  for (const [id, entry] of handoffs) if (entry.expires <= Date.now() || entry.token !== token) handoffs.delete(id);
  if (handoffs.size >= 8) {
    const first = handoffs.keys().next();
    if (!first.done) handoffs.delete(first.value);
  }
  const id = requestId();
  handoffs.set(id, { token, expires: Date.now() + 900_000, intent });
  window.setTimeout(() => handoffs.delete(id), 900_000);
  return id;
}
export function getIntent(id: string, token: string) {
  const entry = handoffs.get(id);
  return entry?.token === token && entry.expires > Date.now() ? entry.intent : undefined;
}
