import type { Context, Plan, Task } from './action-api';
import { cnDay, shiftDay } from './action-intent';

export function createWeekPreview(opened = Date.now()) {
  const date = cnDay(opened);
  const parent = -51;
  const visitor = -52;
  const me = -53;
  const dateAt = (offset: number, time: string) => `${shiftDay(date, offset)}T${time}:00+08:00`;
  function task(
    id: string,
    title: string,
    offset: number,
    time: string,
    assignee_id: number,
    status: Task['status'],
  ): Task {
    return { id, title, assignee_id, status, due: dateAt(offset, time), available: true, note: '' };
  }
  function plan(
    id: string,
    title: string,
    offset: number,
    time: string,
    status: Plan['status'],
    tasks: Task[] = [],
  ): Plan {
    return {
      id,
      title,
      status,
      tasks,
      revision: 1,
      owner_id: parent,
      people: 5,
      at: dateAt(offset, time),
      dishes: [],
      shopping: [],
      bought: [],
      events: [],
    };
  }
  const data: Context = {
    me_id: me,
    members: [
      { id: parent, name: '爸爸' },
      { id: visitor, name: '妈妈' },
      { id: me, name: '体验账号' },
    ],
    plans: [
      plan('example-birthday', '给外婆过生日', 0, '18:30', 'active', [
        task('example-veg', '买菜', 0, '09:00', parent, 'done'),
        task('example-cake', '取生日蛋糕', 0, '15:30', visitor, 'done'),
        task('example-pickup', '接外婆', 0, '17:00', me, 'pending'),
        task('example-supper', '准备晚餐', 0, '17:30', parent, 'accepted'),
      ]),
      plan('example-tidy', '一起整理客厅', -1, '19:00', 'closed', [
        task('example-carton', '收好旧纸箱', -1, '18:00', visitor, 'done'),
      ]),
      plan('example-dumpling', '全家包饺子', 2, '18:30', 'active', [
        task('example-shop', '准备饺子食材', 2, '15:30', visitor, 'done'),
      ]),
      plan('example-park', '一起去公园', 6, '14:00', 'active', [
        task('example-snack', '准备水和点心', 6, '11:00', parent, 'accepted'),
      ]),
    ],
  };
  return { data, now: Date.parse(dateAt(0, '16:00')) };
}
