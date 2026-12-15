import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

/** 管家形象（D-141）：首页问候卡片上是全身，底部菜单中间那格是头像 */
export const BUTLER = `${import.meta.env.BASE_URL}demo/butler.webp`;
export const BUTLER_HEAD = `${import.meta.env.BASE_URL}demo/butler-head.webp`;

/** 图标颜色：iOS 系统色。只给服务、我的、今天这些入口上色，底部菜单和操作按钮保持黑白 */
export const TONE = {
  red: '#ff3b30',
  orange: '#ff9500',
  yellow: '#f5b400',
  green: '#34c759',
  teal: '#30b0c7',
  blue: '#007aff',
  indigo: '#5856d6',
  purple: '#af52de',
  pink: '#ff2d55',
  brown: '#a2845e',
  gray: '#8e8e93',
} as const;

/** 彩色图标块的 style：颜色走 CSS 变量 --c（服务页 emoji 方块、快递公司标这些拿它打底） */
export const tone = (c: string) => ({ '--c': c }) as CSSProperties;

/**
 * 服务页的一格。能用的必须给 `to`（点了打开哪页）：居民端服务（/s/<目录>/），或首页里的二级页（/demo/<页>，正式页面还没做的）；
 * 页面还没做的写 live: false，点了提示即将上线。类型上保证不会出现「标成能用、点了进不去」。
 * key 是服务的稳定编号，运营后台按它下发开关（D-139，api/menu.ts）：/s/<目录>/ 的服务用目录名，报事报修 repair、快递驿站 parcels。
 */
export type DemoService = {
  key: string;
  name: string;
  /** 浅色圆角方块里的彩色 emoji，颜色 color 给方块打底 */
  emoji: string;
  color: string;
} & (
  | {
      live: true;
      to: string;
    }
  | { live: false; to?: never }
);
type LiveService = Extract<DemoService, { live: true }>;

export interface ServiceGroup {
  name: string;
  items: DemoService[];
}

/** 居民服务页展示范围和顺序。key 沿用运营服务分发的稳定编号。 */
export const SERVICE_GROUPS: ServiceGroup[] = [
  {
    name: '家庭',
    items: [
      { key: 'album', name: 'AI相册', emoji: '🖼️', color: TONE.pink, live: true, to: '/s/album/' },
      { key: 'drawing', name: 'AI绘画', emoji: '🎨', color: TONE.purple, live: true, to: '/s/drawing/' },
      { key: 'family-plan', name: '家庭规划', emoji: '📅', color: TONE.indigo, live: true, to: '/s/family-plan/' },
      { key: 'memoir', name: '家族回忆录', emoji: '📜', color: TONE.red, live: true, to: '/s/memoir/' },
      { key: 'idphoto', name: '证件照', emoji: '📷', color: TONE.blue, live: true, to: '/s/idphoto/' },
    ],
  },
  {
    name: '物业',
    items: [
      { key: 'repair', name: '报事报修', emoji: '🔧', color: TONE.orange, live: true, to: '/demo/tickets' },
      { key: 'complaints', name: '投诉建议', emoji: '📝', color: TONE.blue, live: true, to: '/s/complaints/' },
      { key: 'bills', name: '生活缴费', emoji: '🧾', color: TONE.green, live: true, to: '/s/bills/' },
      { key: 'gov-notices', name: '物业公告', emoji: '📢', color: TONE.orange, live: true, to: '/s/gov/notices' },
    ],
  },
  {
    name: '生活',
    items: [
      { key: 'ledger', name: '生活记账', emoji: '📒', color: TONE.teal, live: true, to: '/s/ledger/' },
      { key: 'recipes', name: '智能菜谱', emoji: '🍳', color: TONE.orange, live: true, to: '/s/recipes/' },
      { key: 'legal', name: '法律咨询', emoji: '⚖️', color: TONE.indigo, live: true, to: '/s/legal/' },
      { key: 'policy', name: '政务大厅', emoji: '🏛️', color: TONE.yellow, live: true, to: '/s/policy/hall' },
    ],
  },
  {
    name: '养老',
    items: [
      { key: 'health', name: 'AI问诊', emoji: '🩺', color: TONE.teal, live: true, to: '/s/health/' },
      { key: 'health-records', name: '健康档案', emoji: '📁', color: TONE.blue, live: true, to: '/s/health-archive/' },
      { key: 'medication', name: '用药提醒', emoji: '💊', color: TONE.indigo, live: true, to: '/s/medication/' },
      { key: 'chronic', name: '慢病管理', emoji: '📈', color: TONE.green, live: true, to: '/s/chronic/' },
      { key: 'report', name: '报告解读', emoji: '📋', color: TONE.blue, live: true, to: '/s/report/' },
    ],
  },
  {
    name: '教育',
    items: [
      { key: 'essay', name: '作业批改', emoji: '✏️', color: TONE.orange, live: true, to: '/s/essay/' },
      { key: 'learning-plan', name: '学习规划', emoji: '🎯', color: TONE.blue, live: true, to: '/s/learning-plan/' },
      { key: 'study', name: '错题回顾', emoji: '📕', color: TONE.red, live: true, to: '/s/study/wrong' },
      { key: 'speaking', name: '口语练习', emoji: '🗣️', color: TONE.teal, live: true, to: '/s/speaking/' },
    ],
  },
];

export const WORK_ASSISTANT: LiveService = {
  key: 'writing',
  name: '工作助手',
  emoji: '💼',
  color: TONE.indigo,
  live: true,
  to: '/s/writing/work',
};

/** 运营菜单未返回时隐藏服务。已停用的 key 不出现在服务页和常用入口。 */
export type MenuState = { off: ReadonlySet<string> } | { error: string } | null;

export const menuShows = (menu: MenuState, key: string): boolean =>
  !!menu && 'off' in menu && !menu.off.has(key === 'elder-family' ? 'elder' : key);

export const visibleGroups = (menu: MenuState): ServiceGroup[] =>
  SERVICE_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((s) => menuShows(menu, s.key)),
  })).filter((g) => g.items.length > 0);

const MENU_ITEMS = new Map(SERVICE_GROUPS.flatMap((g) => g.items).map((s) => [s.key, s]));

/** 与服务页分开，保留首页与抽屉已有的常用入口。 */
const PINNED_KEYS = ['repair', 'bills', 'policy', 'vault', 'health', 'album'];
const PINNED_OVERRIDES: Record<string, LiveService> = {
  policy: {
    key: 'policy',
    name: '惠民政策',
    emoji: '🧧',
    color: TONE.yellow,
    live: true,
    to: '/s/policy/',
  },
  vault: {
    key: 'vault',
    name: '家庭私档',
    emoji: '🔐',
    color: TONE.indigo,
    live: true,
    to: '/s/vault/',
  },
};

const OTHER_EMOJI: Record<string, string> = {
  select: '🛍️',
  gov: '🏛️',
  parcels: '📦',
  security: '🛡️',
  life: '🛒',
  shops: '🏪',
  pets: '🐶',
  swap: '♻️',
  elder: '👵',
  companion: '💬',
  rehab: '🤸',
  mind: '💗',
  fitness: '🏋️',
  picturebook: '📖',
  weekly: '📊',
  assistant: '📅',
  jobs: '💼',
  writing: '✍️',
  'ai-conversation': '💬',
  study: '🎒',
};

/** 消息和儿童服务切换仍可显示服务页之外的图标。 */
export const serviceEmoji = (key: string): string | undefined =>
  PINNED_OVERRIDES[key]?.emoji ?? OTHER_EMOJI[key] ?? MENU_ITEMS.get(key)?.emoji;

export const pinnedServices = (menu: MenuState): LiveService[] =>
  PINNED_KEYS.map((key) => PINNED_OVERRIDES[key] ?? MENU_ITEMS.get(key)).filter(
    (s): s is LiveService => !!s?.live && menuShows(menu, s.key),
  );

/** 轻提示：演示里还没接的按钮点了说清楚，不装作成功 */
const ToastCtx = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastLayer({ children }: { children: ReactNode }) {
  const [text, setText] = useState('');
  const [shown, setShown] = useState(false);
  const timer = useRef(0);
  const show = useCallback((t: string) => {
    window.clearTimeout(timer.current);
    setText(t);
    setShown(true);
    timer.current = window.setTimeout(() => setShown(false), 2200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className={`dm-toast${shown ? ' on' : ''}`} role="status">
        {text}
      </div>
    </ToastCtx.Provider>
  );
}

/** 「早上好 / 下午好…」按手机当地时间 */
export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 13) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 「张三」→「张」，头像里放姓 */
export const initial = (name: string) => name.slice(0, 1);

/** ISO 时间 → 「11月9日 15:30」（手机当地时间） */
export function shortTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
