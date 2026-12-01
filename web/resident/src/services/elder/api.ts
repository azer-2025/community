import { api, tokenStore } from '../../api/client';

/** 银发守护接口（backend/app/routers/eldercare.py）。 */

export const BASE = '/demo/elder';

export type AlertKind = 'sos' | 'fall' | 'no_checkin';
export type AlertStatus = 'open' | 'notified' | 'acked' | 'escalated' | 'handled' | 'cancelled';

export interface AlertBrief {
  id: number;
  kind: AlertKind;
  kind_name: string;
  status: AlertStatus;
  status_name: string;
  source_name: string;
  created_at: string;
  active: boolean;
}

export interface Stage {
  key: 'raise' | 'notify' | 'ack' | 'escalate' | 'ticket' | 'result';
  title: string;
  done: boolean;
  at: string | null;
  text: string;
}

export interface AlertDetail extends AlertBrief {
  elder: { id: number; name: string; house: string };
  acked_at: string | null;
  acked_by: string;
  ack_action: string;
  escalated_at: string | null;
  escalate_seconds: number;
  outcome: string;
  ticket: { no: string; status_name: string } | null;
  stages: Stage[];
  events: { at: string; text: string }[];
  can_ack: boolean;
  can_false_alarm: boolean;
  can_safe: boolean;
}

/** 今天的报平安：done 已报 / away 外出暂停 / waiting 还没到点 / late 过点没报 */
export type CheckinState = 'done' | 'away' | 'waiting' | 'late';

export interface ElderStatus {
  id: number;
  name: string;
  age: number;
  house: string;
  relation: string;
  consent: boolean;
  checkin_time: string;
  checked_in_today: boolean;
  last_checkin_at: string | null;
  last_checkin: string | null;
  checkin_state: CheckinState;
  away: { from: string; to: string; note: string; now: boolean } | null;
  device: { id: string; online: boolean; seen_at: string | null; battery: number | null } | null;
  contacts: { name: string; relation: string }[];
  active_alert: AlertBrief | null;
  recent_alerts: AlertBrief[];
}

export interface HomeData {
  me: ElderStatus | null;
  guarded: ElderStatus[];
  demo: boolean;
  family_care_demo: boolean;
  rules: { escalate_seconds: number; remind_minutes: number; family_minutes: number; away_max_days: number };
}

export const getHome = () => api<HomeData>('/api/eldercare/home');
export const getElder = (id: number) => api<ElderStatus>(`/api/eldercare/elders/${id}`);
export const getAlert = (id: number) => api<AlertDetail>(`/api/eldercare/alerts/${id}`);
export const sos = (heldMs: number) =>
  api<AlertDetail>('/api/eldercare/sos', { method: 'POST', json: { held_ms: heldMs } });
export const checkin = () => api<ElderStatus>('/api/eldercare/checkin', { method: 'POST' });
export const setAway = (id: number, start: string, end: string, note: string) =>
  api<ElderStatus>(`/api/eldercare/elders/${id}/away`, { method: 'PUT', json: { start, end, note } });
export const clearAway = (id: number) => api<ElderStatus>(`/api/eldercare/elders/${id}/away`, { method: 'DELETE' });
export const ack = (id: number, action: 'know' | 'handle' | 'false_alarm') =>
  api<AlertDetail>(`/api/eldercare/alerts/${id}/ack`, { method: 'POST', json: { action } });
export const elderSafe = (id: number) => api<AlertDetail>(`/api/eldercare/alerts/${id}/safe`, { method: 'POST' });
export const demoFall = () => api<AlertDetail>('/api/eldercare/demo/fall', { method: 'POST' });

/** 演示：家属换成老人的手机看看。原来的令牌先存在本标签页里，点「切回我自己」换回来。 */
const BACK_KEY = 'hys-elder-demo-back';
export interface DemoBack {
  token: string;
  name: string;
}
export const demoBack = (): DemoBack | null => {
  const raw = sessionStorage.getItem(BACK_KEY);
  return raw ? (JSON.parse(raw) as DemoBack) : null;
};
export async function demoAsElder(id: number) {
  const r = await api<{ token: string; name: string }>(`/api/eldercare/demo/as/${id}`, { method: 'POST' });
  sessionStorage.setItem(BACK_KEY, JSON.stringify({ token: tokenStore.get(), name: r.name }));
  tokenStore.set(r.token);
}
export function demoLeave() {
  const back = demoBack();
  if (back) tokenStore.set(back.token);
  sessionStorage.removeItem(BACK_KEY);
}

/** 时间显示：今天的只写「08:42」，别的天写「11月10日 08:42」 */
export function when(isoText: string | null) {
  if (!isoText) return '';
  const d = new Date(isoText);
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

export function whenSec(isoText: string) {
  return new Date(isoText).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

/** 「2031-04-03」→「4月3日」 */
export const dayText = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

export const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

export const CHECKIN_TEXT: Record<CheckinState, string> = {
  done: '今天已报平安',
  away: '外出中，暂停报平安',
  waiting: '还没到报平安时间',
  late: '今天还没报平安',
};

export const tone = (a: AlertBrief): 'red' | 'orange' | 'green' | 'gray' =>
  a.active ? (a.status === 'acked' ? 'orange' : 'red') : a.status === 'cancelled' ? 'gray' : 'green';
