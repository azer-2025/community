import {
  CalendarDays,
  Car,
  CloudSun,
  HandCoins,
  Images,
  type LucideIcon,
  Map as MapIcon,
  ShoppingBasket,
  Stethoscope,
  UtensilsCrossed,
  Wrench,
} from 'lucide-react';
import { TONE } from './ui';

/**
 * 技能包：澍智管家能办哪些事，居民自己开关。关掉的技能，首页输入框上方对应的快捷按钮就不出现。
 * 内置技能是管家自己的能力；第三方服务要居民同意授权才开（演示版还没真的接这些平台）。
 * 开关存在这台手机上（localStorage），还没有中台接口。
 */
export type SkillId =
  | 'property'
  | 'life'
  | 'health'
  | 'policy'
  | 'album'
  | 'planner'
  | 'amap'
  | 'weather'
  | 'meituan'
  | 'didi';

export interface Skill {
  id: SkillId;
  name: string;
  /** 一句话说清能干什么 */
  desc: string;
  /** 能这样问（技能卡上的小标签） */
  asks: string[];
  icon: LucideIcon;
  color: string;
  /** 第三方服务：开启前要居民同意授权，uses 是会用到居民的哪些信息 */
  vendor?: { uses: string };
  /** 新装好时默认开不开 */
  on: boolean;
}

export const SKILLS: Skill[] = [
  {
    id: 'property',
    name: '物业助手',
    desc: '报修、缴费、查快递，物业的事一句话办',
    asks: ['拍照报修', '查快递', '交物业费'],
    icon: Wrench,
    color: TONE.orange,
    on: true,
  },
  {
    id: 'life',
    name: '生活助手',
    desc: '保洁、维修、送水，平台统一价上门',
    asks: ['找保洁', '送水上门', '修空调'],
    icon: ShoppingBasket,
    color: TONE.teal,
    on: true,
  },
  {
    id: 'health',
    name: '健康助手',
    desc: '问诊导诊、用药提醒、替老人约体检',
    asks: ['约体检', '这药怎么吃', '血压偏高'],
    icon: Stethoscope,
    color: TONE.red,
    on: true,
  },
  {
    id: 'policy',
    name: '政策助手',
    desc: '按你家的情况找能领的补贴',
    asks: ['领补贴', '高龄津贴', '以旧换新'],
    icon: HandCoins,
    color: TONE.yellow,
    on: true,
  },
  {
    id: 'album',
    name: '相册助手',
    desc: '家里人拍的照片，按人、按时间找',
    asks: ['家庭相册', '去年国庆的照片'],
    icon: Images,
    color: TONE.pink,
    on: true,
  },
  {
    id: 'planner',
    name: '规划助手',
    desc: '日程、待办、周末去哪，帮你排好',
    asks: ['明天提醒我交水费', '周末带老人去哪'],
    icon: CalendarDays,
    color: TONE.indigo,
    on: false,
  },
  {
    id: 'amap',
    name: '高德地图',
    desc: '路线、周边、到家还要多久',
    asks: ['去社区医院怎么走', '附近的药店'],
    icon: MapIcon,
    color: TONE.blue,
    vendor: { uses: '你的位置，只在你问路、找周边时用' },
    on: false,
  },
  {
    id: 'weather',
    name: '和风天气',
    desc: '天气预报，变天提醒老人添衣',
    asks: ['明天要带伞吗'],
    icon: CloudSun,
    color: TONE.teal,
    vendor: { uses: '小区所在的城市' },
    on: false,
  },
  {
    id: 'meituan',
    name: '美团',
    desc: '外卖、团购，附近好店',
    asks: ['点个午饭', '附近的理发店'],
    icon: UtensilsCrossed,
    color: TONE.yellow,
    vendor: { uses: '你的位置和收货地址' },
    on: false,
  },
  {
    id: 'didi',
    name: '滴滴出行',
    desc: '叫车，替家里老人叫车',
    asks: ['叫车去医院', '给我妈叫个车'],
    icon: Car,
    color: TONE.orange,
    vendor: { uses: '你的位置和手机号' },
    on: false,
  },
];

export type SkillState = Record<SkillId, boolean>;

const KEY = 'hys-demo-skills';

export function loadSkills(): SkillState {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SkillState>;
  return Object.fromEntries(SKILLS.map((s) => [s.id, saved[s.id] ?? s.on])) as SkillState;
}

export function saveSkills(state: SkillState) {
  localStorage.setItem(KEY, JSON.stringify(state));
}
