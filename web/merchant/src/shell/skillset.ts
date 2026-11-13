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
 * 内置技能是店长助手自己的能力；第三方平台要店长授权才开，开了以后用平台导出的账单导入（各平台还没开放接口）。
 * 开关存在中台（merchant.skills，docs/rules/merchant.md「技能」），只有店长能改；默认开不开也以中台为准。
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
  /** 第三方平台：开启前要店长同意授权，uses 是会用到店里的哪些信息，howto 是去哪导出账单（平台还没开放接口） */
  vendor?: { uses: string; howto: string };
}

export const SKILLS: Skill[] = [
  {
    id: 'marketing',
    name: '营销助手',
    desc: '朋友圈、小红书、抖音文案，一次出 3 稿，违禁词标红',
    asks: ['写朋友圈文案', '新品上架怎么推'],
    icon: Megaphone,
    color: TONE.orange,
  },
  {
    id: 'orders',
    name: '接单助手',
    desc: '新单提醒、催单回复、忙时自动排队',
    asks: ['有新单吗', '还有几单没出'],
    icon: ShoppingBag,
    color: TONE.blue,
  },
  {
    id: 'analysis',
    name: '数据分析',
    desc: '看接单数据：哪个时段忙、什么卖得好、和昨天比',
    asks: ['分析今天的接单', '什么卖得最好'],
    icon: ChartColumn,
    color: TONE.indigo,
  },
  {
    id: 'report',
    name: '报告助手',
    desc: '自动写经营日报、周报，能直接发给合伙人',
    asks: ['生成今天的日报', '写一份周报'],
    icon: FileText,
    color: TONE.teal,
  },
  {
    id: 'reviews',
    name: '评价助手',
    desc: '差评提醒，帮你拟好回复',
    asks: ['帮我回差评'],
    icon: MessageSquareReply,
    color: TONE.green,
  },
  {
    id: 'stock',
    name: '补货助手',
    desc: '按卖得快慢算明天备多少货',
    asks: ['明天备多少货'],
    icon: PackageSearch,
    color: TONE.brown,
  },
  {
    id: 'meituan',
    name: '美团收银',
    desc: '导入美团管家的菜品排行，日报、爆品按它算',
    asks: ['昨天卖得最好的是什么'],
    icon: WalletCards,
    color: TONE.yellow,
    vendor: {
      uses: '你导出的菜品排行（商品、销量、金额）',
      howto: '在美团管家电脑端的「报表 → 菜品排行」选一天导出 Excel，到「销售数据」上传，选这是哪一天的。',
    },
  },
  {
    id: 'eleme',
    name: '饿了么',
    desc: '导入饿了么的订单，外卖营业额算进日报',
    asks: ['昨天外卖收了多少'],
    icon: Truck,
    color: TONE.blue,
    vendor: {
      uses: '你导出的订单（下单时间、状态、实收）',
      howto: '在饿了么商家版电脑端的订单查询里导出订单 Excel，到「销售数据」上传；取消的单不算，按下单时间分天。',
    },
  },
  {
    id: 'pay',
    name: '收钱码账单',
    desc: '导入微信、支付宝收款账单，收款汇总进日报',
    asks: ['昨天收了多少钱'],
    icon: WalletCards,
    color: TONE.green,
    vendor: {
      uses: '你导出的收款账单（时间、金额、状态）',
      howto:
        '在微信、支付宝的「账单」里申请下载账单（发到邮箱），解压出 CSV 到「销售数据」上传；只算收入，退款的不算。',
    },
  },
];

export type SkillState = Record<SkillId, boolean>;
