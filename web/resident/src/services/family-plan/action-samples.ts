import type { Context, Plan, Task } from './action-api';

/* 冻结为独立虚构样例：从不从账号或家庭档案取数据，不持久化。 */
const after = (offset: number) => new Date(Date.now() + offset * 3600_000).toISOString();
const guest = -202;
const host = -201;
const helper = -203;

function task(id: string, title: string, due: number, assignee_id: number, status: Task['status'], note = ''): Task {
  return { id, title, due: after(due), assignee_id, status, note, available: true };
}

export const samples: readonly Plan[] = [
  {
    id: 'weekend-dinner',
    revision: 1,
    owner_id: host,
    title: '周末家宴',
    at: after(50),
    people: 4,
    status: 'active',
    dishes: ['清蒸鲈鱼', '番茄炒蛋', '香菇青菜'],
    shopping: ['鲈鱼 · 1 条', '番茄 · 2 个', '鸡蛋 · 4 个', '青菜 · 500 克'],
    bought: [],
    tasks: [task('a1', '买齐晚餐食材', 47, guest, 'pending'), task('a2', '准备餐桌和碗筷', 49, host, 'accepted')],
    events: [{ type: 'create', by: host, task_id: null, at: after(-2), note: '' }],
  },
  {
    id: 'birthday',
    revision: 3,
    owner_id: host,
    title: '生日晚餐',
    at: after(31),
    people: 5,
    status: 'active',
    dishes: ['玉米排骨汤', '蒜蓉西兰花', '小蛋糕'],
    shopping: ['排骨 · 700 克', '玉米 · 2 根', '西兰花 · 1 颗', '蛋糕 · 1 个'],
    bought: ['排骨 · 700 克', '玉米 · 2 根'],
    tasks: [
      task('b1', '买剩下的蔬菜和蛋糕', 28, guest, 'declined', '临时加班，原时间来不及。'),
      task('b2', '确认到场人数', -5, host, 'done'),
      task('b3', '装饰餐桌', 30, helper, 'accepted'),
    ],
    events: [
      { type: 'create', by: host, task_id: null, at: after(-8), note: '' },
      { type: 'done', by: host, task_id: 'b2', at: after(-5), note: '' },
      { type: 'decline', by: guest, task_id: 'b1', at: after(-1), note: '临时加班，原时间来不及。' },
    ],
  },
  {
    id: 'dumplings',
    revision: 4,
    owner_id: guest,
    title: '一起包饺子',
    at: after(-18),
    people: 3,
    status: 'closed',
    dishes: ['白菜猪肉饺子'],
    shopping: ['饺子皮 · 500 克', '白菜 · 300 克', '猪肉馅 · 300 克'],
    bought: ['饺子皮 · 500 克', '白菜 · 300 克', '猪肉馅 · 300 克'],
    tasks: [task('c1', '买好饺子皮和馅料', -21, guest, 'done'), task('c2', '调馅并准备餐桌', -19, helper, 'done')],
    events: [
      { type: 'create', by: guest, task_id: null, at: after(-50), note: '' },
      { type: 'done', by: guest, task_id: 'c1', at: after(-22), note: '' },
      { type: 'done', by: helper, task_id: 'c2', at: after(-19), note: '' },
      { type: 'close', by: guest, task_id: null, at: after(-17), note: '聚餐已办成。' },
    ],
  },
];

export const sampleContext: Context = {
  me_id: -999,
  members: [
    { id: host, name: '示例发起人' },
    { id: guest, name: '示例家人甲' },
    { id: helper, name: '示例家人乙' },
  ],
  plans: [],
};
