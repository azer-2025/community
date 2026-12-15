import { type Context, memberName, type Plan, type Task } from './action-api';
import { planDate, shiftDay, validDay } from './action-intent';

export type Waiting = 'respond' | 'confirm' | 'adjust' | 'expired';
type RowState = Waiting | 'done' | 'open' | 'pending' | 'late';
export type BoardRow = {
  key: string;
  title: string;
  day: string;
  at: string;
  person: string;
  state: RowState;
  plan: Plan;
  task?: Task;
};
export const isWaiting = (state: RowState): state is Waiting =>
  state === 'respond' || state === 'confirm' || state === 'adjust' || state === 'expired';

function taskState(plan: Plan, task: Task, me: number, now: number): RowState {
  if (task.status === 'done') return 'done';
  const late = Date.parse(task.due) <= now;
  if (plan.owner_id === me && (task.status === 'declined' || task.available === false)) return 'adjust';
  if (task.status === 'pending' && task.assignee_id === me && task.available !== false)
    return late ? 'expired' : 'respond';
  if (late) return 'late';
  return task.status === 'pending' || task.status === 'declined' ? 'pending' : 'open';
}

export function planBoard(data: Context, now: number) {
  const days = new Map<string, BoardRow[]>();
  const waiting: BoardRow[] = [];
  const add = (row: BoardRow) => {
    if (!validDay(row.day)) return;
    const list = days.get(row.day);
    if (list) list.push(row);
    else days.set(row.day, [row]);
    if (isWaiting(row.state)) waiting.push(row);
  };
  for (const plan of data.plans) {
    if (plan.status === 'cancelled') continue;
    add({
      key: plan.id,
      title: plan.title,
      at: plan.at,
      day: planDate(plan.at),
      person: `${memberName(data, plan.owner_id)}发起`,
      plan,
      state:
        plan.status === 'closed'
          ? 'done'
          : plan.owner_id === data.me_id && plan.status === 'ready'
            ? 'confirm'
            : 'open',
    });
    for (const task of plan.tasks) {
      if (plan.status === 'closed' && task.status !== 'done') continue;
      add({
        key: `${plan.id}/${task.id}`,
        title: task.title,
        at: task.due,
        day: planDate(task.due),
        person: memberName(data, task.assignee_id),
        plan,
        task,
        state: taskState(plan, task, data.me_id, now),
      });
    }
  }
  const compare = (a: BoardRow, b: BoardRow) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key);
  for (const list of days.values()) list.sort(compare);
  waiting.sort(compare);
  return { days, waiting };
}

export const finished = (rows: BoardRow[]) => rows.filter(({ state }) => state === 'done').length;
export const monthFirst = (date: string) => `${date.slice(0, 8)}01`;

export function shiftMonth(date: string, step: number) {
  const next = new Date(`${monthFirst(date)}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + step);
  return next.toISOString().slice(0, 10);
}

export function datesInMonth(date: string) {
  const first = monthFirst(date);
  const next = shiftMonth(first, 1);
  const dates: string[] = [];
  for (let i = 0; i < 31; i++) {
    const day = shiftDay(first, i);
    if (day >= next || !validDay(day)) break;
    dates.push(day);
  }
  return dates;
}
