import {
  Building2,
  Download,
  HardHat,
  Headset,
  HeartHandshake,
  LayoutGrid,
  type LucideIcon,
  Megaphone,
  ShieldCheck,
  Siren,
  Users,
  Wrench,
} from 'lucide-react';
import type { Role } from './types';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  color: string;
  roles: Role[];
  badge?: 'alerts' | 'handoffs';
}
export interface NavGroup {
  title: string;
  items: NavItem[];
}

const ALL: Role[] = ['manager', 'supervisor', 'duty', 'cs'];

// roles 为空 = 仅平台管理员；admin 能看到全部菜单
export const NAV: NavGroup[] = [
  { title: '', items: [{ to: '/', label: '概览', icon: LayoutGrid, color: '#0f7b6c', roles: ALL }] },
  {
    title: '报修',
    items: [
      {
        to: '/tickets',
        label: '工单看板',
        icon: Wrench,
        color: '#ff9500',
        roles: ['manager', 'supervisor', 'duty', 'cs'],
      },
      { to: '/workers', label: '师傅与排班', icon: HardHat, color: '#007aff', roles: ['supervisor', 'manager'] },
    ],
  },
  {
    title: '银发守护',
    items: [
      { to: '/alerts', label: '值班告警', icon: Siren, color: '#ff3b30', roles: ['duty', 'manager'], badge: 'alerts' },
      { to: '/elders', label: '老人与家属', icon: HeartHandshake, color: '#ff2d55', roles: ['manager', 'duty'] },
    ],
  },
  {
    title: '居民服务',
    items: [
      { to: '/handoffs', label: '人工坐席', icon: Headset, color: '#af52de', roles: ['cs'], badge: 'handoffs' },
      { to: '/notices', label: '通知与活动', icon: Megaphone, color: '#ff6b2c', roles: ['manager'] },
      { to: '/houses', label: '房屋与居民', icon: Building2, color: '#30b0c7', roles: ['manager'] },
      { to: '/export', label: '数据导出', icon: Download, color: '#5e6b7a', roles: ['manager'] },
    ],
  },
  {
    title: '平台',
    items: [
      { to: '/platform', label: '审计与计量', icon: ShieldCheck, color: '#5856d6', roles: [] },
      { to: '/staff', label: '账号管理', icon: Users, color: '#8e8e93', roles: [] },
    ],
  },
];

export const allowed = (item: NavItem, role: Role) => role === 'admin' || item.roles.includes(role);

/** 登录后默认进入的页面：值班员直接进告警，客服直接进坐席。 */
export function homeFor(role: Role): string {
  return role === 'duty' ? '/alerts' : role === 'cs' ? '/handoffs' : '/';
}
