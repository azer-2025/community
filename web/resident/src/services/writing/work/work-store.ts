/** 纯个人工作助手本地持久化与预置演示数据（仅限本人私有，不与家庭/社区共享） */

export type TaskPriority = 'high' | 'medium' | 'low';

export interface WorkTask {
  id: string;
  title: string;
  time: string;
  tag: string;
  priority: TaskPriority;
  done: boolean;
  note?: string;
}

export interface WorkNote {
  id: string;
  title: string;
  date: string;
  duration: string;
  summary: string;
  decisions: string[];
  actions: { id: string; text: string; synced?: boolean }[];
}

export type VaultCategory = '模板' | '项目' | '清单' | '灵感';

export interface WorkDoc {
  id: string;
  title: string;
  category: VaultCategory;
  content: string;
  updatedAt: string;
  pinned?: boolean;
}

const K_TASKS = 'hys_work_tasks_v1';
const K_NOTES = 'hys_work_notes_v1';
const K_DOCS = 'hys_work_docs_v1';

const SEED_TASKS: WorkTask[] = [
  {
    id: 'wt-1',
    title: 'Q2 产品评审会核心方案定稿',
    time: '10:30',
    tag: '会议',
    priority: 'high',
    done: false,
    note: '重点对齐首屏加载目标与交互动效验收口径',
  },
  {
    id: 'wt-2',
    title: '向合作方发送阶段交付进度邮件',
    time: '14:00',
    tag: '沟通',
    priority: 'high',
    done: false,
    note: '附最新测试地址与里程碑排期表',
  },
  {
    id: 'wt-3',
    title: '核对本月差旅发票与项目报销单',
    time: '16:30',
    tag: '行政',
    priority: 'medium',
    done: false,
  },
  {
    id: 'wt-4',
    title: '整理本周个人工作周报与下周计划',
    time: '18:00',
    tag: '复盘',
    priority: 'medium',
    done: false,
  },
  {
    id: 'wt-5',
    title: '更新季度个人 OKR 关键结果进度',
    time: '09:30',
    tag: '目标',
    priority: 'low',
    done: true,
  },
];

const SEED_NOTES: WorkNote[] = [
  {
    id: 'wn-1',
    title: 'Q2 体验升级与交付节奏评审会',
    date: '今天 10:00',
    duration: '45 分钟',
    summary:
      '明确本季度核心目标是统一移动端苹果视觉语言、压缩首屏响应时长至 1.2s 内，并完成个人工作台四项效率工具上线。',
    decisions: ['全站弹窗统一锚定真实可见视口，彻底消除软键盘遮挡', '每周五下午 17:00 固定做一次 15 分钟体验走查'],
    actions: [
      { id: 'wa-1', text: '周三前输出新版交互验收清单并发给研发', synced: false },
      { id: 'wa-2', text: '整理核心页面加载耗时基线报告', synced: false },
    ],
  },
  {
    id: 'wn-2',
    title: '大客户定制需求前置沟通速记',
    date: '昨天 15:30',
    duration: '30 分钟',
    summary: '客户希望增加私有文档检索与一键导出周报能力，重点关注数据隔离与移动端操作流畅度。',
    decisions: ['个人资料库默认仅本地与个人账号私有可见', '先提供轻量 Markdown 模板库，二期评估全文检索'],
    actions: [{ id: 'wa-3', text: '明早 10 点前发送报价与排期确认邮件', synced: false }],
  },
  {
    id: 'wn-3',
    title: '个人技术复盘与效率工具梳理',
    date: '3 天前',
    duration: '20 分钟',
    summary: '将重复的邮件开场白、周报结构和上线自查项沉淀到个人资料库，每次写作可节省约 60% 起草时间。',
    decisions: ['建立「周报 / 汇报 / 上线清单」三类高频个人模板'],
    actions: [{ id: 'wa-4', text: '补充英文商务跟进邮件模板到资料库', synced: true }],
  },
];

const SEED_DOCS: WorkDoc[] = [
  {
    id: 'wd-1',
    title: '周报高效模板（成果 · 推进 · 风险）',
    category: '模板',
    pinned: true,
    updatedAt: '今天',
    content:
      '【本周核心成果】\n1. 完成 XXX 模块上线，关键指标提升 XX%\n2. 推动解决 XXX 阻塞问题，提前 1 天交付\n\n【下周重点计划】\n1. 启动 XXX 评审与排期（预计周三完成）\n2. 跟进 XXX 客户反馈并闭环优化\n\n【需要协同与风险】\n- 需 XXX 团队在周四前确认接口字段',
  },
  {
    id: 'wd-2',
    title: '向上汇报金字塔沟通框架',
    category: '模板',
    pinned: true,
    updatedAt: '昨天',
    content:
      '1. 先给结论：这件事目前进展正常 / 有风险，需要您拍板 A 还是 B。\n2. 摆出事实：用 3 条以内关键数据说明现状。\n3. 给出方案：推荐方案一（成本低、周期短），备选方案二。\n4. 明确下一步：确认后我会在今晚 18:00 前推进落地。',
  },
  {
    id: 'wd-3',
    title: '版本发布前个人自查 Checklist',
    category: '清单',
    updatedAt: '3 天前',
    content:
      '□ TypeScript 类型检查与生产构建 0 报错\n□ 核心流程在 iOS Safari 真机验证（键盘、滚动、弹窗）\n□ 异常网络与空态提示均已覆盖\n□ 生产环境健康检查 /api/health 返回 200 OK',
  },
  {
    id: 'wd-4',
    title: '商务英文邮件常用开场与收尾',
    category: '项目',
    updatedAt: '5 天前',
    content:
      '开场：\n- Hope this email finds you well.\n- Following up on our discussion earlier today regarding...\n\n推进：\n- Please let me know if you have any questions or feedback by Friday.\n\n收尾：\n- Best regards,\n- Looking forward to your reply.',
  },
];

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, val: T) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

export function loadWorkTasks(): WorkTask[] {
  return readJson(K_TASKS, SEED_TASKS);
}

export function saveWorkTasks(list: WorkTask[]) {
  writeJson(K_TASKS, list);
}

export function appendWorkTask(title: string, tag = '纪要待办', priority: TaskPriority = 'medium', time = '17:00') {
  const cur = loadWorkTasks();
  const next: WorkTask = {
    id: `wt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim(),
    time,
    tag,
    priority,
    done: false,
  };
  saveWorkTasks([next, ...cur]);
  return next;
}

export function loadWorkNotes(): WorkNote[] {
  return readJson(K_NOTES, SEED_NOTES);
}

export function saveWorkNotes(list: WorkNote[]) {
  writeJson(K_NOTES, list);
}

export function loadWorkDocs(): WorkDoc[] {
  return readJson(K_DOCS, SEED_DOCS);
}

export function saveWorkDocs(list: WorkDoc[]) {
  writeJson(K_DOCS, list);
}
