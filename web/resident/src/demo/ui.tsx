import {
  Activity,
  BookHeart,
  BookOpen,
  Briefcase,
  Brush,
  CalendarDays,
  ChartColumn,
  ChefHat,
  Dumbbell,
  FileText,
  GraduationCap,
  HandCoins,
  Heart,
  HeartHandshake,
  IdCard,
  Images,
  Languages,
  type LucideIcon,
  MessageCircle,
  Package,
  PawPrint,
  PenLine,
  Pill,
  Receipt,
  Scale,
  ShieldCheck,
  ShoppingBasket,
  Smile,
  Sparkles,
  Stethoscope,
  Store,
  Tag,
  Wallet,
  Wrench,
} from 'lucide-react';
import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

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

/** 彩色图标块的 style：颜色走 CSS 变量 --c（demo.css 的 .dm-c） */
export const tone = (c: string) => ({ '--c': c }) as CSSProperties;

/**
 * 服务页的一格。能用的必须给 `to`（点了打开哪页）：居民端服务（/s/<目录>/），或首页里的二级页（/demo/<页>，正式页面还没做的）；
 * 页面还没做的写 live: false，点了提示即将上线。类型上保证不会出现「标成能用、点了进不去」。
 */
export type DemoService = {
  name: string;
  icon: LucideIcon;
  color: string;
} & (
  | {
      live: true;
      to: string;
      /** 放进抽屉「常用应用」 */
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

/**
 * 居民端的全部服务，按居民要办的事分类（服务页按这个顺序排，抽屉「常用应用」取 pin 的）。
 * 来源：《AI 服务清单（50 项）》里给居民的 29 项，加上物业本来就有的报修、缴费、快递；
 * 家庭管家就是首页的对话本身，不重复列；通知活动在「社区」页。
 */
export const SERVICE_GROUPS: ServiceGroup[] = [
  {
    name: '物业',
    desc: '报修、缴费、快递，家里的事物业来办',
    items: [
      { name: '报事报修', icon: Wrench, color: TONE.orange, live: true, to: '/demo/tickets' },
      { name: '物业缴费', icon: Receipt, color: TONE.green, live: true, to: '/s/bills/' },
      { name: '快递驿站', icon: Package, color: TONE.brown, live: true, to: '/demo/parcels' },
      { name: '家庭安防', icon: ShieldCheck, color: TONE.teal, live: true, to: '/s/security/' },
    ],
  },
  {
    name: '生活',
    desc: '上门服务、记账、吃饭、养宠',
    items: [
      { name: '生活助手', icon: ShoppingBasket, color: TONE.orange, live: true, to: '/s/life/', pin: true },
      { name: '周边好店', icon: Store, color: TONE.teal, live: true, to: '/s/shops/' },
      { name: '家庭账本', icon: Wallet, color: TONE.teal, live: true, to: '/s/ledger/' },
      { name: '营养菜谱', icon: ChefHat, color: TONE.orange, live: true, to: '/s/recipes/' },
      { name: '宠物管家', icon: PawPrint, color: TONE.brown, live: true, to: '/s/pets/' },
      { name: '邻里闲置', icon: Tag, color: TONE.yellow, live: true, to: '/s/swap/' },
    ],
  },
  {
    name: '健康养老',
    desc: '老人守护、问诊、吃药、康复',
    items: [
      { name: '银发守护', icon: Heart, color: TONE.red, live: true, to: '/s/elder/' },
      { name: 'AI 问诊', icon: Stethoscope, color: TONE.teal, live: true, to: '/s/health/' },
      { name: '用药提醒', icon: Pill, color: TONE.indigo, live: true, to: '/s/medication/' },
      { name: '慢病管理', icon: Activity, color: TONE.green, live: true, to: '/s/chronic/' },
      { name: '报告解读', icon: FileText, color: TONE.blue, live: true, to: '/s/report/' },
      { name: '老人陪伴', icon: MessageCircle, color: TONE.orange, live: true, to: '/s/companion/' },
      { name: '康复训练', icon: HeartHandshake, color: TONE.pink, live: true, to: '/s/rehab/' },
      { name: '心理陪伴', icon: Smile, color: TONE.pink, live: true, to: '/s/mind/' },
      { name: '健身教练', icon: Dumbbell, color: TONE.orange, live: true, to: '/s/fitness/' },
    ],
  },
  {
    name: '教育',
    desc: '孩子的作业、口语、阅读',
    items: [
      { name: '成长伙伴', icon: GraduationCap, color: TONE.blue, live: true, to: '/s/study/', pin: true },
      { name: '口语陪练', icon: Languages, color: TONE.teal, live: true, to: '/s/speaking/' },
      { name: '作文批改', icon: PenLine, color: TONE.orange, live: true, to: '/s/essay/' },
      { name: '绘本伴读', icon: BookOpen, color: TONE.purple, live: true, to: '/s/picturebook/' },
      { name: '学情周报', icon: ChartColumn, color: TONE.green, live: true, to: '/s/weekly/' },
    ],
  },
  {
    name: '规划',
    desc: '补贴政策、日程、求职、法律',
    items: [
      { name: '惠民政策', icon: HandCoins, color: TONE.yellow, live: true, to: '/s/policy/', pin: true },
      { name: '私人助理', icon: CalendarDays, color: TONE.red, live: true, to: '/s/assistant/' },
      { name: '求职', icon: Briefcase, color: TONE.brown, live: true, to: '/s/jobs/' },
      { name: '法律咨询', icon: Scale, color: TONE.indigo, live: true, to: '/s/legal/' },
    ],
  },
  {
    name: '记录与创作',
    desc: '家庭照片、画画、写作',
    items: [
      { name: 'AI 相册', icon: Images, color: TONE.pink, live: true, to: '/s/album/', pin: true },
      { name: 'AI 绘画', icon: Brush, color: TONE.purple, live: true, to: '/s/drawing/', pin: true },
      { name: '家族回忆录', icon: BookHeart, color: TONE.red, live: true, to: '/s/memoir/' },
      { name: '写作翻译', icon: Sparkles, color: TONE.purple, live: true, to: '/s/writing/' },
      { name: '证件照', icon: IdCard, color: TONE.blue, live: true, to: '/s/idphoto/' },
    ],
  },
];

/** 抽屉「常用应用」 */
export const PINNED_SERVICES = SERVICE_GROUPS.flatMap((g) =>
  g.items.filter((s): s is LiveService => s.live && !!s.pin),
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
