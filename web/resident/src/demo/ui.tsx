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
  PawPrint,
  PenLine,
  Pill,
  Scale,
  ShieldCheck,
  ShoppingBasket,
  Smile,
  Sparkles,
  Stethoscope,
  Store,
  Tag,
  Wallet,
} from 'lucide-react';
import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

/** 抽屉、服务页共用的服务清单：按《AI 服务清单（50 项）》给居民的 29 项（家庭管家就是这个会话本身，不重复列）。 */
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

export interface DemoService {
  name: string;
  icon: LucideIcon;
  color: string;
  /** 一期上线；二、三期点开提示即将上线 */
  live: boolean;
  /** 点了打开的页面：居民端正式服务（/s/<目录>/），或演示页的二级页（/demo/<页>，正式页面还在做的） */
  to?: string;
}

export const SERVICE_GROUPS: { name: string; items: DemoService[] }[] = [
  {
    name: '家庭',
    items: [
      { name: 'AI 相册', icon: Images, color: TONE.pink, live: true, to: '/s/album/' },
      { name: 'AI 绘画', icon: Brush, color: TONE.purple, live: true, to: '/s/drawing/' },
      { name: '生活助手', icon: ShoppingBasket, color: TONE.orange, live: true, to: '/demo/life' },
      { name: '周边好店', icon: Store, color: TONE.teal, live: true, to: '/s/shops/' },
      { name: '家庭安防', icon: ShieldCheck, color: TONE.green, live: true },
      { name: '惠民政策', icon: HandCoins, color: TONE.yellow, live: true, to: '/demo/policy' },
      { name: '家庭账本', icon: Wallet, color: TONE.teal, live: false },
      { name: '营养菜谱', icon: ChefHat, color: TONE.orange, live: false },
      { name: '宠物管家', icon: PawPrint, color: TONE.brown, live: false },
      { name: '家族回忆录', icon: BookHeart, color: TONE.red, live: false },
    ],
  },
  {
    name: '银发与健康',
    items: [
      { name: '银发守护', icon: Heart, color: TONE.red, live: true },
      { name: '健康咨询', icon: Stethoscope, color: TONE.teal, live: true },
      { name: '用药提醒', icon: Pill, color: TONE.indigo, live: true },
      { name: '慢病管理', icon: Activity, color: TONE.green, live: false },
      { name: '报告解读', icon: FileText, color: TONE.blue, live: false },
      { name: '老人陪伴', icon: MessageCircle, color: TONE.orange, live: false },
      { name: '康复训练', icon: HeartHandshake, color: TONE.pink, live: false },
    ],
  },
  {
    name: '孩子',
    items: [
      { name: '成长伙伴', icon: GraduationCap, color: TONE.blue, live: true, to: '/s/study/' },
      { name: '口语陪练', icon: Languages, color: TONE.teal, live: false },
      { name: '作文批改', icon: PenLine, color: TONE.orange, live: false },
      { name: '绘本伴读', icon: BookOpen, color: TONE.purple, live: false },
      { name: '学情周报', icon: ChartColumn, color: TONE.green, live: false },
    ],
  },
  {
    name: '个人',
    items: [
      { name: '私人助理', icon: CalendarDays, color: TONE.red, live: false },
      { name: '求职', icon: Briefcase, color: TONE.brown, live: false },
      { name: '写作翻译', icon: Sparkles, color: TONE.purple, live: false },
      { name: '证件照', icon: IdCard, color: TONE.blue, live: false },
      { name: '邻里闲置', icon: Tag, color: TONE.yellow, live: false },
      { name: '法律咨询', icon: Scale, color: TONE.indigo, live: false },
      { name: '心理陪伴', icon: Smile, color: TONE.pink, live: false },
      { name: '健身教练', icon: Dumbbell, color: TONE.orange, live: false },
    ],
  },
];

/** 一期上线的服务（服务页宫格用） */
export const LIVE_SERVICES = SERVICE_GROUPS.flatMap((g) => g.items.filter((s) => s.live));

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
