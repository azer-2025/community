import { isFamilyPlanDemo } from '../services/family-plan/api';
import { type DemoService, type MenuState, menuShows, TONE } from './ui';

// 服务首页只跟云端精简版（PR #296）的 22 个格子和一个独立入口。
// 其他已存在的服务保留自己的路由，不在首页列出。本地旧后端没有的服务不得指去不相关页面。
const local = (key: string, name: string, emoji: string, color: string, to: string): DemoService => ({
  key,
  name,
  emoji,
  color,
  to,
  live: true,
});
const cloudOnly = (key: string, name: string, emoji: string, color: string): DemoService => ({
  key,
  name,
  emoji,
  color,
  live: false,
});

const groups = [
  {
    name: '家庭',
    items: [
      local('album', 'AI相册', '🖼️', TONE.pink, '/s/album/'),
      local('drawing', 'AI绘画', '🎨', TONE.purple, '/s/drawing/'),
      local('family-plan', '家庭规划', '📅', TONE.indigo, '/s/family-plan/'),
      local('memoir', '家族回忆录', '📜', TONE.red, '/s/memoir/'),
      local('idphoto', '证件照', '📷', TONE.blue, '/s/idphoto/'),
    ],
  },
  {
    name: '物业',
    items: [
      local('repair', '报事报修', '🔧', TONE.orange, '/demo/tickets'),
      local('complaints', '投诉建议', '📝', TONE.blue, '/s/complaints/'),
      local('bills', '生活缴费', '🧾', TONE.green, '/s/bills/'),
      local('gov-notices', '物业公告', '📢', TONE.orange, '/s/gov/notices'),
      local('select', '社区优选', '🧺', TONE.green, '/s/select/'),
    ],
  },
  {
    name: '生活',
    items: [
      local('ledger', '生活记账', '📒', TONE.teal, '/s/ledger/'),
      local('recipes', '智能菜谱', '🍳', TONE.orange, '/s/recipes/'),
      local('legal', '法律咨询', '⚖️', TONE.indigo, '/s/legal/'),
      local('policy', '政务大厅', '🏛️', TONE.yellow, '/s/policy/hall'),
    ],
  },
  {
    name: '养老',
    items: [
      local('health', 'AI问诊', '🩺', TONE.teal, '/s/health/'),
      local('health-records', '健康档案', '📁', TONE.blue, '/s/health-archive/'),
      local('medication', '用药提醒', '💊', TONE.indigo, '/s/medication/'),
      local('chronic', '慢病管理', '📈', TONE.green, '/s/chronic/'),
      local('report', '报告解读', '📋', TONE.blue, '/s/report/'),
    ],
  },
  {
    name: '教育',
    items: [
      local('essay', '作业批改', '✏️', TONE.orange, '/s/essay/'),
      local('learning-plan', '学习规划', '🎯', TONE.blue, '/s/learning-plan/'),
      local('study', '错题回顾', '📕', TONE.red, '/s/study/wrong'),
      local('speaking', '口语练习', '🗣️', TONE.teal, '/s/speaking/'),
    ],
  },
  {
    name: '工作助手',
    items: [
      local('work-schedule', '个人日程待办', '📅', TONE.indigo, '/s/writing/work/schedule'),
      local('writing', '职场写作翻译', '✍️', TONE.green, '/s/writing/work'),
      local('work-notes', '会议纪要速记', '🗒️', TONE.blue, '/s/writing/work/notes'),
      local('work-vault', '个人资料库', '🗂️', TONE.orange, '/s/writing/work/vault'),
    ],
  },
];

// 这个可选链接只用于本机预览，由启动时显式给定；不会发送本地居民令牌、查询或表单。
const cloudPaths: Readonly<Record<string, string>> = {
  'family-plan': '/r/s/family-plan/',
  complaints: '/r/s/complaints/',
  'learning-plan': '/r/s/learning-plan/',
};

export function cloudServiceUrl(key: string) {
  const setting = import.meta.env.VITE_COMMUNITY_REFERENCE_ORIGIN;
  const path = cloudPaths[key];
  if (!path || !setting || !['127.0.0.1', 'localhost'].includes(window.location.hostname)) return;
  try {
    const ref = new URL(setting);
    if (!['http:', 'https:'].includes(ref.protocol) || ref.username || ref.password) return;
    return new URL(path, ref.origin).href;
  } catch {
    return;
  }
}

export const workAssistant = {
  key: 'writing',
  name: '工作助手',
  emoji: '💼',
  color: TONE.indigo,
  to: '/s/writing/work',
};

export const compactServiceGroups = (menu: MenuState) =>
  groups
    .map(({ name, items }) => ({
      name,
      items: items.filter(
        (item) =>
          menuShows(menu, item.key) ||
          (item.key.startsWith('work-') && menuShows(menu, 'writing')) ||
          (item.key === 'family-plan' && isFamilyPlanDemo() && Boolean(menu && 'error' in menu)),
      ),
    }))
    .filter(({ items }) => items.length > 0);
