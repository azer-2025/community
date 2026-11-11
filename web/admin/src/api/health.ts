/** AI 问诊卫生服务中心工作台接口（backend/app/routers/health.py 的 /api/health/desk/*）。 */

export type ApptStatus = 'pending' | 'confirmed' | 'moved' | 'done' | 'cancelled';

export interface HealthDoctor {
  id: number;
  name: string;
  dept: string;
  title: string;
  good_at: string;
  family: boolean;
  shifts?: { weekday: number; half: 'am' | 'pm' }[];
}

export type Summary = Record<string, string>;

export interface DeskAppt {
  id: number;
  no: string;
  status: ApptStatus;
  status_name: string;
  starts_at: string;
  day: string;
  at: string;
  doctor: HealthDoctor;
  patient: { id: number; name: string; house: string; phone_tail: string };
  booked_by: { id: number; name: string } | null;
  note: string;
  summary: Summary | null;
  summary_review: '' | 'ok' | 'bad';
  created_at: string;
  moved_from: string | null;
  move_reason: string;
  cancelled_by: string;
  cancel_reason: string;
  overdue: boolean;
}

export interface DeskList {
  items: DeskAppt[];
  counts: Record<ApptStatus, number>;
  statuses: Record<ApptStatus, string>;
  today: string;
}

export interface Slot {
  at: string;
  half: 'am' | 'pm';
  left: number;
  open: boolean;
}

export interface Triage {
  level: string;
  level_name: string;
  dept: string;
  reason: string;
  tips: string[];
}

export interface Referral {
  id: number;
  doctor: string;
  question: string;
  summary: Summary | null;
  status: 'open' | 'replied';
  status_name: string;
  reply: string;
  created_at: string;
  replied_at: string | null;
  resident?: { id: number; name: string; house: string };
}

export interface FamilyView {
  doctor: HealthDoctor;
  residents: { id: number; name: string; house: string; signed_on: string }[];
  summaries: {
    chat_id: number;
    resident: { id: number; name: string };
    title: string;
    created_at: string;
    triage: Triage | null;
    summary: Summary;
  }[];
  referrals: Referral[];
  fields: Record<string, string>;
}

export const SUMMARY_FIELDS: Record<string, string> = {
  chief: '主诉',
  duration: '持续时间',
  accompany: '伴随症状',
  history: '既往病史',
  medication: '在用的药',
  advice: '建议',
};

const WEEK = '日一二三四五六';

/** 2026-11-12 → 11月12日 周四 */
export function dayText(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const w = new Date(y, m - 1, d).getDay();
  return `${m}月${d}日 周${WEEK[w]}`;
}

/** 时段结束：09:00 → 09:30 */
export function slotEnd(at: string): string {
  const [h, m] = at.split(':').map(Number);
  const t = h * 60 + m + 30;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
