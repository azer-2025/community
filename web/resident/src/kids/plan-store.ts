export type Subject = 'chinese' | 'math' | 'english';
export type DayBucket = 'today' | 'tomorrow';

export interface PlanItem {
  id: string;
  subject: Subject;
  title: string;
  focus: string;
  day: DayBucket;
  time: string;
  minutes: number;
  color: number;
  done: boolean;
  link?: { label: string; to: string };
}

export const SUBJECT_NAMES: Record<Subject, string> = {
  chinese: '语文',
  math: '数学',
  english: '英语',
};

export const LEARNING_PLAN_STORE = 'hys.learning-plan.v1';

export const SEED_PLANS: PlanItem[] = [
  {
    id: 'p1',
    subject: 'math',
    title: '分数应用题',
    focus: '10 道专项练习',
    day: 'today',
    time: '19:00',
    minutes: 30,
    color: 0,
    done: false,
    link: { label: '去错题回顾', to: '/s/study/wrong' },
  },
  {
    id: 'p2',
    subject: 'english',
    title: '英语口语跟读',
    focus: 'Unit 4 对话跟读',
    day: 'today',
    time: '19:40',
    minutes: 20,
    color: 1,
    done: false,
    link: { label: '去口语练习', to: '/s/speaking/' },
  },
  {
    id: 'p3',
    subject: 'chinese',
    title: '古诗词背诵',
    focus: '《山居秋暝》默写',
    day: 'today',
    time: '20:10',
    minutes: 15,
    color: 2,
    done: false,
    link: { label: '去作文批改', to: '/s/essay/' },
  },
  {
    id: 'p4',
    subject: 'math',
    title: '口算速算练习',
    focus: '两页混合运算',
    day: 'today',
    time: '20:30',
    minutes: 15,
    color: 6,
    done: true,
  },
  {
    id: 'p5',
    subject: 'english',
    title: '高频词听写',
    focus: '20 个核心单词',
    day: 'tomorrow',
    time: '07:40',
    minutes: 15,
    color: 3,
    done: false,
  },
  {
    id: 'p6',
    subject: 'chinese',
    title: '现代文阅读',
    focus: '课外短文 2 篇',
    day: 'tomorrow',
    time: '18:30',
    minutes: 25,
    color: 4,
    done: false,
  },
];

export function loadPlans(): PlanItem[] {
  try {
    const raw = localStorage.getItem(LEARNING_PLAN_STORE);
    if (!raw) return SEED_PLANS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as PlanItem[]) : SEED_PLANS;
  } catch {
    return SEED_PLANS;
  }
}

export function savePlans(items: PlanItem[]) {
  try {
    localStorage.setItem(LEARNING_PLAN_STORE, JSON.stringify(items));
  } catch {
    // 忽略隐私模式写入限制
  }
}

export function togglePlanItem(id: string): PlanItem[] {
  const next = loadPlans().map((it) => (it.id === id ? { ...it, done: !it.done } : it));
  savePlans(next);
  return next;
}
