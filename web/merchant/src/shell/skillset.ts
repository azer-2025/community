import {
  ChartColumn,
  FileText,
  type LucideIcon,
  Megaphone,
  MessageSquareReply,
  PackageSearch,
  ShoppingBag,
  Truck,
  WalletCards,
} from 'lucide-react';
import { TONE } from './ui';

/**
 * 技能包：AI 店长能办哪些事，店长自己开关。关掉的技能，首页输入框上方对应的快捷按钮就不出现。
 * 内置技能是店长助手自己的能力；第三方平台要店长授权才开（还没真的接这些平台）。
 * 开关存在这台手机上（localStorage），还没有中台接口。
 */
export type SkillId =
  | 'marketing'
  | 'orders'
  | 'analysis'
  | 'report'
  | 'reviews'
  | 'stock'
  | 'meituan'
  | 'eleme'
  | 'pay';

export interface Skill {
  id: SkillId;
  name: string;
  desc: string;
  /** 能这样问（技能卡上的小标签） */
  asks: string[];
  icon: LucideIcon;
  color: string;
  /** 第三方平台：开启前要店长同意授权，uses 是会用到店里的哪些信息 */
  vendor?: { uses: string };
  on: boolean;
}

export const SKILLS: Skill[] = [
  {
    id: 'marketing',
    name: '营销助手',
    desc: '朋友圈、小红书、抖音文案，一次出 3 稿，违禁词标红',
    asks: ['写朋友圈文案', '新品上架怎么推'],
    icon: Megaphone,
    color: TONE.orange,
    on: true,
  },
  {
    id: 'orders',
    name: '接单助手',
    desc: '新单提醒、催单回复、忙时自动排队',
    asks: ['有新单吗', '还有几单没出'],
    icon: ShoppingBag,
    color: TONE.blue,
    on: true,
  },
  {
    id: 'analysis',
    name: '数据分析',
    desc: '看接单数据：哪个时段忙、什么卖得好、和昨天比',
    asks: ['分析今天的接单', '什么卖得最好'],
    icon: ChartColumn,
    color: TONE.indigo,
    on: true,
  },
  {
    id: 'report',
    name: '报告助手',
    desc: '自动写经营日报、周报，能直接发给合伙人',
    asks: ['生成今天的日报', '写一份周报'],
    icon: FileText,
    color: TONE.teal,
    on: true,
  },
  {
    id: 'reviews',
    name: '评价助手',
    desc: '差评提醒，帮你拟好回复',
    asks: ['帮我回差评'],
    icon: MessageSquareReply,
    color: TONE.green,
    on: true,
  },
  {
    id: 'stock',
    name: '补货助手',
    desc: '按卖得快慢算明天备多少货',
    asks: ['明天备多少货'],
    icon: PackageSearch,
    color: TONE.brown,
    on: false,
  },
  {
    id: 'meituan',
    name: '美团收银',
    desc: '每天自动拉收银流水，不用再导表',
    asks: ['同步昨天的流水'],
    icon: WalletCards,
    color: TONE.yellow,
    vendor: { uses: '收银流水和商品清单' },
    on: false,
  },
  {
    id: 'eleme',
    name: '饿了么',
    desc: '外卖订单和社区订单放在一起接',
    asks: ['外卖有新单吗'],
    icon: Truck,
    color: TONE.blue,
    vendor: { uses: '外卖订单和店铺资料' },
    on: false,
  },
  {
    id: 'pay',
    name: '收钱码账单',
    desc: '微信、支付宝收款汇总进日报',
    asks: ['今天收了多少钱'],
    icon: WalletCards,
    color: TONE.green,
    vendor: { uses: '收款记录' },
    on: false,
  },
];

export type SkillState = Record<SkillId, boolean>;

const KEY = 'hys-merchant-skills';

export function loadSkills(): SkillState {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SkillState>;
  return Object.fromEntries(SKILLS.map((s) => [s.id, saved[s.id] ?? s.on])) as SkillState;
}

export function saveSkills(state: SkillState) {
  localStorage.setItem(KEY, JSON.stringify(state));
}
