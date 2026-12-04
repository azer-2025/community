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
      /** 高频常用：首页「常用服务」和抽屉「常用应用」 */
      pin?: boolean;
    }
  | { live: false; to?: never; pin?: never }
);
type LiveService = Extract<DemoService, { live: true }>;

export interface ServiceGroup {
  name: string;
  /** 一句话说清这类管什么 */
  desc: string;
  items: DemoService[];
}

/** 服务页每组先摆几个，多出来的收进这组的「更多」 */
export const GROUP_FOLD = 8;

/**
 * 居民端的全部服务，按居民要办的事分类（服务页按这个顺序排，首页「常用服务」、抽屉「常用应用」取 pin 的）。
 * 来源：《AI 服务清单（50 项）》里给居民的 29 项，加上物业本来就有的报修、缴费、快递；
 * 家庭管家就是首页的对话本身，不重复列；通知活动在「社区」页。
 * 不设「规划」大类（D-139）：惠民政策、法律咨询归生活，私人助理、社区招聘、写作翻译归工作。
 * 社区优选、社区治理（D-146、D-147）和物业同级，一个目录拆成四格，key 写成「目录-功能」。
 */
export const SERVICE_GROUPS: ServiceGroup[] = [
  {
    name: '物业',
    desc: '报修、缴费、公告，家里的事物业来办',
    items: [
      { key: 'repair', name: '报事报修', emoji: '🔧', color: TONE.orange, live: true, to: '/demo/tickets', pin: true },
      { key: 'bills', name: '生活缴费', emoji: '🧾', color: TONE.green, live: true, to: '/s/bills/', pin: true },
      { key: 'gov-notices', name: '物业公告', emoji: '📢', color: TONE.orange, live: true, to: '/s/gov/notices' },
      {
        key: 'parcels',
        name: '快递驿站',
        emoji: '📦',
        color: TONE.brown,
        live: true,
        to: '/demo/parcels',
        pin: true,
      },
      { key: 'security', name: '家庭安防', emoji: '🛡️', color: TONE.teal, live: true, to: '/s/security/' },
    ],
  },
  {
    name: '社区优选',
    desc: '今天下单明天自提，产地看得见，邻居一起拼',
    items: [
      { key: 'select-daily', name: '每日优选', emoji: '🥬', color: TONE.green, live: true, to: '/s/select/daily' },
      { key: 'select-origin', name: '产地溯源', emoji: '🌾', color: TONE.brown, live: true, to: '/s/select/origin' },
      { key: 'select-group', name: '拼团接龙', emoji: '🙋', color: TONE.orange, live: true, to: '/s/select/group' },
      { key: 'select-gift', name: '节日礼盒', emoji: '🎁', color: TONE.red, live: true, to: '/s/select/gift' },
    ],
  },
  {
    name: '社区治理',
    desc: '随手报事、问政策、做志愿',
    items: [
      { key: 'gov-report', name: '随手拍', emoji: '📷', color: TONE.blue, live: true, to: '/s/gov/report' },
      { key: 'gov-policy', name: '政策问答', emoji: '💡', color: TONE.yellow, live: true, to: '/s/gov/policy' },
      { key: 'gov-volunteer', name: '志愿服务', emoji: '🤝', color: TONE.red, live: true, to: '/s/gov/volunteer' },
    ],
  },
  {
    name: '生活',
    desc: '记账、吃饭、补贴、法律',
    items: [
      {
        key: 'life',
        name: '生活助手',
        emoji: '🛒',
        color: TONE.orange,
        live: true,
        to: '/s/life/',
        pin: true,
      },
      { key: 'policy', name: '惠民政策', emoji: '🧧', color: TONE.yellow, live: true, to: '/s/policy/', pin: true },
      { key: 'shops', name: '周边好店', emoji: '🏪', color: TONE.teal, live: true, to: '/s/shops/' },
      { key: 'ledger', name: '生活记账', emoji: '📒', color: TONE.teal, live: true, to: '/s/ledger/' },
      { key: 'recipes', name: '智能菜谱', emoji: '🍳', color: TONE.orange, live: true, to: '/s/recipes/' },
      { key: 'pets', name: '宠物管家', emoji: '🐶', color: TONE.brown, live: true, to: '/s/pets/' },
      { key: 'swap', name: '邻里闲置', emoji: '♻️', color: TONE.yellow, live: true, to: '/s/swap/' },
      { key: 'legal', name: '法律咨询', emoji: '⚖️', color: TONE.indigo, live: true, to: '/s/legal/' },
    ],
  },
  {
    name: '健康养老',
    desc: '家庭私档、问诊、用药和健康管理',
    items: [
      { key: 'elder-family', name: '家庭守护', emoji: '💗', color: TONE.red, live: true, to: '/demo/elder/family' },
      { key: 'elder', name: '银发守护', emoji: '👵', color: TONE.red, live: true, to: '/demo/elder/' },
      { key: 'vault', name: '家庭私档', emoji: '🔐', color: TONE.indigo, live: true, to: '/s/vault/', pin: true },
      { key: 'health', name: 'AI 问诊', emoji: '🩺', color: TONE.teal, live: true, to: '/s/health/', pin: true },
      { key: 'medication', name: '用药提醒', emoji: '💊', color: TONE.indigo, live: true, to: '/s/medication/' },
      { key: 'chronic', name: '慢病管理', emoji: '📈', color: TONE.green, live: true, to: '/s/chronic/' },
      { key: 'report', name: '报告解读', emoji: '📋', color: TONE.blue, live: true, to: '/s/report/' },
      { key: 'companion', name: '老人陪伴', emoji: '💬', color: TONE.orange, live: true, to: '/s/companion/' },
      { key: 'rehab', name: '康复训练', emoji: '🤸', color: TONE.pink, live: true, to: '/s/rehab/' },
      { key: 'mind', name: '心理陪伴', emoji: '💗', color: TONE.pink, live: true, to: '/s/mind/' },
      { key: 'fitness', name: '健身教练', emoji: '🏋️', color: TONE.orange, live: true, to: '/s/fitness/' },
    ],
  },
  {
    name: '教育',
    desc: '孩子的作业、口语和学习周报',
    items: [
      { key: 'study', name: '成长伙伴', emoji: '🎒', color: TONE.blue, live: true, to: '/s/study/', pin: true },
      { key: 'speaking', name: '口语陪练', emoji: '🗣️', color: TONE.teal, live: true, to: '/s/speaking/' },
      { key: 'essay', name: '作文批改', emoji: '✏️', color: TONE.orange, live: true, to: '/s/essay/' },
      { key: 'picturebook', name: '绘本伴读', emoji: '📖', color: TONE.purple, live: true, to: '/s/picturebook/' },
      { key: 'weekly', name: '学情周报', emoji: '📊', color: TONE.green, live: true, to: '/s/weekly/' },
    ],
  },
  {
    name: '工作',
    desc: '日程和待办',
    items: [
      { key: 'assistant', name: '私人助理', emoji: '📅', color: TONE.red, live: true, to: '/s/assistant/' },
      { key: 'jobs', name: '社区招聘', emoji: '💼', color: TONE.brown, live: true, to: '/s/jobs/' },
      { key: 'writing', name: '写作翻译', emoji: '✍️', color: TONE.purple, live: true, to: '/s/writing/' },
    ],
  },
  {
    name: '记录与创作',
    desc: '家庭照片、画画、回忆录、证件照',
    items: [
      { key: 'album', name: 'AI 相册', emoji: '🖼️', color: TONE.pink, live: true, to: '/s/album/', pin: true },
      { key: 'drawing', name: 'AI 绘画', emoji: '🎨', color: TONE.purple, live: true, to: '/s/drawing/' },
      { key: 'memoir', name: '家族回忆录', emoji: '📜', color: TONE.red, live: true, to: '/s/memoir/' },
      { key: 'idphoto', name: '证件照', emoji: '📷', color: TONE.blue, live: true, to: '/s/idphoto/' },
    ],
  },
];

/**
 * 运营后台下发的服务菜单（D-139）：off 是关掉的服务 key；null 还在读；error 没读出来。
 * 没读出来时不当成全开：服务页显示出错和重试，首页常用服务、抽屉常用应用、快捷按钮都先不出。
 */
export type MenuState = { off: ReadonlySet<string> } | { error: string } | null;

/** 这项服务现在能不能给居民看：菜单读回来了、运营后台没关 */
export const menuShows = (menu: MenuState, key: string): boolean =>
  !!menu && 'off' in menu && !menu.off.has(key === 'elder-family' ? 'elder' : key);

/** 居民服务列表和常用入口暂不展示的服务。 */
const HIDDEN_SERVICE_ENTRIES = new Set([
  'security',
  'parcels',
  'select-daily',
  'select-origin',
  'select-group',
  'select-gift',
  'life',
  'shops',
  'pets',
  'swap',
  'elder-family',
  'elder',
  'companion',
  'rehab',
  'mind',
  'fitness',
  'picturebook',
  'study',
  'jobs',
  'writing',
]);

/** 按展示范围和运营菜单过滤，隐藏没有可用入口的分组。 */
export const visibleGroups = (menu: MenuState): ServiceGroup[] =>
  SERVICE_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((s) => !HIDDEN_SERVICE_ENTRIES.has(s.key) && menuShows(menu, s.key)),
  })).filter((g) => g.items.length > 0);

/** 一个目录拆成几格的服务（社区优选、社区治理），按目录名找 emoji 时用这里的 */
const DIR_EMOJI: Record<string, string> = { select: '🛍️', gov: '🏛️' };
const EMOJI_OF = new Map([
  ...SERVICE_GROUPS.flatMap((g) => g.items).map((s): [string, string] => [s.key, s.emoji]),
  ...Object.entries(DIR_EMOJI),
]);
/** 服务的 emoji（key 是服务目录名），消息来源、儿童服务切换这些地方跟服务页用同一个；服务页没列的返回 undefined */
export const serviceEmoji = (key: string): string | undefined => EMOJI_OF.get(key);

/** 高频常用服务（首页「常用服务」、抽屉「常用应用」），受菜单控制 */
export const pinnedServices = (menu: MenuState): LiveService[] =>
  visibleGroups(menu).flatMap((g) => g.items.filter((s): s is LiveService => s.live && !!s.pin));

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
