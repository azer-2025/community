import {
  Boxes,
  CalendarClock,
  ChartColumn,
  ClipboardList,
  Coins,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  type LucideIcon,
  Megaphone,
  MessageSquareReply,
  PackageSearch,
  PencilLine,
  Store,
  Tag,
  TicketPercent,
  UserRound,
  UsersRound,
  Wallet,
} from 'lucide-react';
import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';
import { type MenuState, menuShows } from '../api/menu';
import type { Role } from '../api/merchant';

/** 图标颜色：iOS 系统色，和居民端一样。只给功能入口上色，底部菜单和操作按钮保持黑白 */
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

/** 彩色图标块的 style：颜色走 CSS 变量 --c（app.css 的 .dm-c） */
export const tone = (c: string) => ({ '--c': c }) as CSSProperties;

export interface BizItem {
  /** 运营端「服务分发」里的服务 key（operator rules.MENU_SERVICES）；不带 key 的（操作日志）不受开关管 */
  key?: string;
  name: string;
  icon: LucideIcon;
  color: string;
  /** 一期能用；其余点开提示即将上线 */
  live: boolean;
  /** 点了打开的页面（商户端路由，basename /m 之后的部分） */
  to?: string;
  /** 放进抽屉「常用应用」 */
  pin?: boolean;
  /** 只有店长能用（店员看不到入口） */
  owner?: boolean;
  /** 入口暂不展示；服务目录里的 key 仍保留，方便以后重新开放 */
  hidden?: boolean;
}

export interface BizGroup {
  name: string;
  desc: string;
  items: BizItem[];
}

/**
 * 商户端的全部功能，按店里要办的事分类（「经营」页按这个顺序排，抽屉「常用应用」取 pin 的）。
 * 对应居民端的「服务」页；来源是 docs/merchant.md 和《AI 服务清单》里给商户的 AI 店长、AI 营销内容。
 */
export const BIZ_GROUPS: BizGroup[] = [
  {
    name: '营销',
    desc: '写文案、做活动，让周边居民知道你',
    items: [
      {
        key: 'marketing',
        name: 'AI 营销',
        icon: Megaphone,
        color: TONE.orange,
        live: true,
        to: '/marketing',
        pin: true,
        owner: true,
      },
      { key: 'credits', name: 'AI 积分', icon: Coins, color: TONE.orange, live: true, to: '/credits', owner: true },
      {
        key: 'coupons',
        name: '优惠券',
        icon: TicketPercent,
        color: TONE.red,
        live: true,
        to: '/coupons',
        hidden: true,
      },
      { key: 'poster', name: '海报设计', icon: ImageIcon, color: TONE.purple, live: true, to: '/poster' },
      {
        key: 'nearby',
        name: '周边好店',
        icon: Store,
        color: TONE.teal,
        live: true,
        to: '/marketing?tab=published',
        owner: true,
      },
    ],
  },
  {
    name: '接单',
    desc: '居民下的单，接单、出餐、配送',
    items: [
      { key: 'orders', name: '接单管理', icon: ClipboardList, color: TONE.blue, live: true, to: '/orders', pin: true },
      { key: 'money', name: '钱袋子', icon: Wallet, color: TONE.green, live: true, to: '/money', pin: true },
      { key: 'reviews', name: '评价回复', icon: MessageSquareReply, color: TONE.green, live: true, to: '/community' },
      { key: 'booking', name: '预约排号', icon: CalendarClock, color: TONE.indigo, live: true, to: '/booking' },
    ],
  },
  {
    name: '数据与报告',
    desc: 'AI 帮你看经营数据、写日报周报月报',
    items: [
      {
        key: 'analysis',
        name: '接单分析',
        icon: ChartColumn,
        color: TONE.indigo,
        live: true,
        to: '/analysis',
        pin: true,
      },
      { key: 'biz_report', name: '经营报告', icon: FileText, color: TONE.blue, live: true, to: '/report', pin: true },
      {
        key: 'sales',
        name: '销售数据',
        icon: FileSpreadsheet,
        color: TONE.green,
        live: true,
        to: '/sales',
        pin: true,
        owner: true,
      },
      { key: 'manual', name: '手工录销售', icon: PencilLine, color: TONE.teal, live: true, to: '/manual', owner: true },
      {
        key: 'restock',
        name: '补货建议',
        icon: PackageSearch,
        color: TONE.brown,
        live: true,
        to: '/goods',
        owner: true,
      },
    ],
  },
  {
    name: '门店',
    desc: '商品、店员、排班',
    items: [
      { key: 'products', name: '商品管理', icon: Tag, color: TONE.yellow, live: true, to: '/products', owner: true },
      { key: 'stores', name: '门店与店员', icon: UsersRound, color: TONE.teal, live: true, to: '/stores', owner: true },
      { key: 'stock', name: '库存', icon: Boxes, color: TONE.brown, live: true, to: '/goods', owner: true },
      { key: 'staffing', name: '排班', icon: UserRound, color: TONE.pink, live: true, to: '/staffing', owner: true },
      { name: '操作日志', icon: History, color: TONE.gray, live: true, to: '/logs', owner: true },
    ],
  },
];

/**
 * 这个角色能看到的功能（店员看不到只给店长的），按运营端下发的服务菜单过滤（D-139）：停发的入口不显示，整组都停发了组也不显示；
 * 菜单还没读到或没读出来时一项不给，由页面说原因、给重试，不当成全开。
 */
export const bizFor = (role: Role, menu: MenuState): BizGroup[] =>
  BIZ_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(
      (s) => !s.hidden && (role === 'owner' || !s.owner) && (s.key ? menuShows(menu, s.key) : !!menu && 'off' in menu),
    ),
  })).filter((g) => g.items.length > 0);

/** 轻提示：还没接的按钮点了说清楚，不装作成功 */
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

/** 头像里放一个字：店名的第一个字 */
export const initial = (name: string) => name.slice(0, 1);

/** 金额（元）→「¥1,234」，带小数的保留两位 */
export function yuan(v: number): string {
  const s = Number.isInteger(v) ? v.toLocaleString('zh-CN') : v.toLocaleString('zh-CN', { minimumFractionDigits: 2 });
  return `¥${s}`;
}
