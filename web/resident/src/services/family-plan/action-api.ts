import { api } from '../../api/client';
import type { MealSnapshot } from '../recipes/meal-api';
import type { MealChoice } from './meal-model';

export const ACTION_API = '/api/family-action';
export type Member = { id: number; name: string };
export type TaskInput = { title: string; assignee_id: number; due: string };
export type Task = TaskInput & {
  id: string;
  status: 'pending' | 'accepted' | 'declined' | 'done';
  note: string;
  available?: boolean;
};
export type Event = { type: string; by: number; task_id: string | null; at: string; note: string };
export type Input = {
  title: string;
  at: string;
  people: number;
  dishes: string[];
  shopping: string[];
  tasks: TaskInput[];
  meal_choice?: MealChoice;
};
export type Plan = Omit<Input, 'tasks'> & {
  id: string;
  revision: number;
  owner_id: number;
  bought: string[];
  meal?: MealSnapshot;
  meal_cost_fen?: number;
  acquired?: string[];
  missing?: string[];
  extra_bought?: string[];
  cook_task_id?: string;
  cooked?: string[];
  cooked_people?: Record<string, number>;
  status: 'active' | 'ready' | 'closed' | 'cancelled';
  tasks: Task[];
  events: Event[];
};
export type Context = { me_id: number; members: Member[]; plans: Plan[] };
export type Action = {
  type:
    | 'accept'
    | 'decline'
    | 'done'
    | 'reassign'
    | 'close'
    | 'cancel'
    | 'purchase'
    | 'reschedule'
    | 'move'
    | 'meal'
    | 'cook'
    | 'manual_meal';
  meal_choice?: MealChoice;
  manual_meal?: { dishes: string[]; shopping: string[]; confirmed: true };
  task_id?: string;
  assignee_id?: number;
  due?: string;
  note?: string;
  item?: string;
  at?: string;
};
const read = { mode: 'same-origin', redirect: 'error', cache: 'no-store' } as const;
export async function hasFamilyAction() {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)) return false;
  const res = await fetch('/openapi.json', { ...read, credentials: 'omit', signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error('暂时无法检查本机家庭协作服务');
  const data = await res.json();
  if (!data.paths || typeof data.paths !== 'object') throw new Error('本机返回了无效的服务状态');
  return !!data.paths[ACTION_API]?.get;
}
export const context = () => api<Context>(ACTION_API, read);
export const detail = (id: string) => api<Plan>(`${ACTION_API}/${encodeURIComponent(id)}`, read);
export const publish = (input: Input, request_id: string) =>
  api<Plan>(ACTION_API, { ...read, method: 'POST', json: { ...input, request_id } });
export const action = (plan: Plan, change: Action, request_id: string) =>
  api<Plan>(`${ACTION_API}/${encodeURIComponent(plan.id)}/actions`, {
    ...read,
    method: 'POST',
    json: { ...change, request_id, revision: plan.revision },
  });
const beijing = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export const showTime = (s: string) => (Number.isNaN(Date.parse(s)) ? '时间未定' : beijing.format(new Date(s)));
export const inputTime = (s: string) =>
  s && Number.isFinite(Date.parse(s)) ? new Date(Date.parse(s) + 8 * 3600_000).toISOString().slice(0, 16) : '';
export const wireTime = (s: string) => (s.length === 16 ? `${s}:00+08:00` : '');
export const requestId = () => crypto.randomUUID?.() ?? `fap-${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const memberName = (data: Context, id: number) =>
  id === data.me_id ? '我' : data.members.find((member) => member.id === id)?.name || '原成员';
export const statusName = { active: '进行中', ready: '待确认办成', closed: '已办成', cancelled: '已取消' };
export const taskStatus = { pending: '待接单', accepted: '已接单', declined: '待调整', done: '已完成' };

export function deterministicTasks(person: number, at: string): TaskInput[] {
  const base = Date.parse(at);
  const now = Date.now();
  const due = (hours: number) =>
    new Date(base - Math.max(0, Math.min(hours * 3600_000, (base - now) * (hours / 4)))).toISOString();
  return [
    { title: '按清单采购食材', assignee_id: person, due: due(3) },
    { title: '备菜和布置餐桌', assignee_id: person, due: due(1) },
    { title: '做饭并开饭', assignee_id: person, due: due(0.25) },
  ];
}

export type Suggestion = {
  title: string;
  at: string;
  people: number;
  tasks: { title: string; due: string }[];
  advice: string;
  label: string;
};
export const suggest = (input: {
  prompt: string;
  at: string;
  people: number;
  mode: 'draft' | 'adjust';
  task_title?: string;
}) =>
  api<Suggestion>(`${ACTION_API}/suggest`, {
    ...read,
    method: 'POST',
    json: input,
    signal: AbortSignal.timeout(65000),
  });
