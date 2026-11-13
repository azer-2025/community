import {
  Bot,
  Cpu,
  Database,
  Handshake,
  HardDrive,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';

export interface MenuLeaf {
  path: string;
  label: string;
  module: string;
  /** 在这一项前面插一行小标题，把同组里的补充功能分开 */
  divider?: string;
}
export interface MenuNode {
  key: string;
  label: string;
  icon: LucideIcon;
  path?: string;
  module?: string;
  children?: MenuLeaf[];
}
export interface MenuSection {
  title: string;
  items: MenuNode[];
}

/**
 * 左侧菜单，按「数字社区运营方」功能图组织：
 * 全项目统筹（看板、分润、结算、合作方门户、合规）+ 七个业务运营板块 + 系统。
 * module 对应后端 rules.MODULES，账号没有这个模块权限就不显示。
 */
export const SECTIONS: MenuSection[] = [
  {
    title: '全项目统筹',
    items: [
      {
        key: 'board',
        label: '运营看板',
        icon: LayoutDashboard,
        children: [
          { path: '/overview', label: '全局看板', module: 'dashboard' },
          { path: '/dashboard', label: '智能体驾驶舱', module: 'dashboard' },
          { path: '/reports', label: '智能体报表', module: 'reports' },
        ],
      },
      {
        key: 'finance',
        label: '分润与结算',
        icon: Wallet,
        children: [
          { path: '/finance/profit', label: '分润管理', module: 'finance' },
          { path: '/finance/settle', label: '财务结算', module: 'finance' },
          { path: '/finance/partners', label: '合作方门户', module: 'finance' },
        ],
      },
      {
        key: 'risk',
        label: '合规管理',
        icon: ShieldCheck,
        children: [
          { path: '/risk/reviews', label: '对话抽检', module: 'risk' },
          { path: '/risk/alerts', label: '风险告警', module: 'risk' },
          { path: '/risk/rules', label: '敏感词与拦截', module: 'risk' },
          { path: '/risk/plans', label: '巡检计划', module: 'risk' },
          { path: '/system/emergency', label: '应急管理', module: 'emergency' },
        ],
      },
    ],
  },
  {
    title: '业务运营',
    items: [
      {
        key: 'user',
        label: '用户运营',
        icon: Users,
        children: [
          { path: '/user/channels', label: '推广渠道', module: 'users' },
          { path: '/user/growth', label: '用户增长', module: 'users' },
          { path: '/user/complaints', label: '客服投诉', module: 'users' },
          { path: '/user/messages', label: '消息触达', module: 'users' },
        ],
      },
      {
        key: 'product',
        label: '产品运营',
        icon: Package,
        children: [
          { path: '/product/menu', label: '服务分发', module: 'products' },
          { path: '/product/pricing', label: '产品与套餐定价', module: 'products' },
          { path: '/product/members', label: '会员营销', module: 'products' },
          { path: '/product/shop-coupons', label: '商户优惠券', module: 'products' },
          { path: '/product/campaigns', label: '活动策划', module: 'products' },
          { path: '/product/satisfaction', label: '满意度', module: 'products' },
        ],
      },
      {
        key: 'service',
        label: '服务接入管理',
        icon: Handshake,
        children: [
          { path: '/service/onboarding', label: '入驻审核', module: 'services' },
          { path: '/service/qualification', label: '资质核验', module: 'services' },
          { path: '/service/config', label: '接入配置', module: 'services' },
          { path: '/service/dispatch', label: '派单履约', module: 'services' },
          { path: '/service/sla', label: 'SLA 考核', module: 'services' },
          { path: '/service/complaints', label: '投诉处理', module: 'services' },
        ],
      },
      {
        key: 'eco',
        label: '智能体生态管理',
        icon: Bot,
        children: [
          { path: '/eco/listing', label: '上架审核', module: 'ecosystem' },
          { path: '/eco/developers', label: '开发者管理', module: 'ecosystem' },
          { path: '/eco/share', label: '分成规则', module: 'ecosystem' },
          { path: '/eco/eval', label: '效果评测', module: 'ecosystem' },
          { path: '/agents', label: '智能体列表', module: 'agents', divider: '自营智能体' },
          { path: '/library/templates', label: '智能体模板', module: 'agents' },
          { path: '/library/phrases', label: '公共话术库', module: 'agents' },
          { path: '/feedback/list', label: 'AI 反馈工单', module: 'feedback' },
          { path: '/feedback/top', label: '高频问题', module: 'feedback' },
        ],
      },
      {
        key: 'model',
        label: '模型与数据运营',
        icon: Database,
        children: [
          { path: '/model/release', label: '模型上线', module: 'models' },
          { path: '/model/audit', label: '授权审计', module: 'models' },
          { path: '/data/products', label: '数据产品', module: 'models' },
          { path: '/data/assets', label: '数据资产入表', module: 'models' },
          { path: '/kb/docs', label: '知识库文档', module: 'kb', divider: '知识库' },
          { path: '/kb/qa', label: '标准问答', module: 'kb' },
        ],
      },
      {
        key: 'compute',
        label: 'Token 与算力运营',
        icon: Cpu,
        children: [
          { path: '/compute/pricing', label: 'Token 定价', module: 'compute' },
          { path: '/compute/quota', label: '套餐额度', module: 'compute' },
          { path: '/compute/idle', label: '闲时出租撮合', module: 'compute' },
          { path: '/compute/usage', label: '算力利用率', module: 'compute' },
        ],
      },
      {
        key: 'device',
        label: '设备与资产运营',
        icon: HardDrive,
        children: [
          { path: '/device/ledger', label: '设备台账', module: 'devices' },
          { path: '/device/activation', label: '激活绑定', module: 'devices' },
          { path: '/device/monitor', label: '运维监控', module: 'devices' },
          { path: '/device/owners', label: '资产方对接', module: 'devices' },
        ],
      },
    ],
  },
  {
    title: '系统',
    items: [
      {
        key: 'tenants',
        label: '系统设置',
        icon: Settings,
        children: [
          { path: '/system/communities', label: '小区管理', module: 'tenants' },
          { path: '/system/users', label: '账号权限', module: 'tenants' },
          { path: '/system/audit', label: '审计日志', module: 'tenants' },
        ],
      },
    ],
  },
];

/** 首页：全局看板，登录后和找不到的路径都回到这里 */
export const HOME = { path: '/overview', label: '全局看板' };

export const MENU: MenuNode[] = SECTIONS.flatMap((s) => s.items);

function allowed(m: MenuNode, modules: string[]): MenuNode | null {
  if (!m.children) return modules.includes(m.module ?? '') ? m : null;
  // 小标题挂在一段的第一项上；第一项没权限被滤掉时，小标题顺延给同段下一项
  const children: MenuLeaf[] = [];
  let pending: string | undefined;
  for (const c of m.children) {
    const divider = c.divider ?? pending;
    if (!modules.includes(c.module)) {
      pending = divider;
      continue;
    }
    pending = undefined;
    children.push(divider ? { ...c, divider } : c);
  }
  return children.length ? { ...m, children } : null;
}

export function sectionsFor(modules: string[]): MenuSection[] {
  return SECTIONS.map((s) => ({
    title: s.title,
    items: s.items.map((m) => allowed(m, modules)).filter((m): m is MenuNode => !!m),
  })).filter((s) => s.items.length > 0);
}

export function menuFor(modules: string[]): MenuNode[] {
  return sectionsFor(modules).flatMap((s) => s.items);
}

/** 顶栏面包屑：按路径找菜单项；详情页（/agents/12）取上一级 */
export function findPage(pathname: string): { group?: string; label: string; path: string } | null {
  for (const m of MENU) {
    if (m.path && pathname === m.path) return { label: m.label, path: m.path };
    for (const c of m.children ?? []) {
      if (pathname === c.path) return { group: m.label, label: c.label, path: c.path };
    }
  }
  const agent = /^\/agents\/(\d+|new)$/.exec(pathname);
  if (agent)
    return { group: '智能体生态管理', label: agent[1] === 'new' ? '新建智能体' : '智能体详情', path: pathname };
  return null;
}
