import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from './api/merchant';

/**
 * 一个商户后台页面的登记信息。每个页面目录 `pages/<功能>/index.ts` 导出 `page`，
 * 这里自动收集，路由和左侧菜单都由它生成：新增页面只加目录，不改 App.tsx 和本文件。
 */
export interface PageDef {
  path: string;
  label: string;
  icon: LucideIcon;
  /** 能看到这个页面的角色：owner 店长、clerk 店员；空数组 = 只有店长 */
  roles: Role[];
  /** 菜单分组，必须是下面 GROUPS 里的一个 */
  group: (typeof GROUPS)[number];
  /** 组内排序，小的在前 */
  order: number;
  component: ComponentType;
  /** 菜单上的数字角标：今天的新订单（由 shell/usePulse 轮询） */
  badge?: 'orders';
}

/** 左侧菜单分组及顺序。 */
export const GROUPS = ['', '订单', '商品', '服务', '营销', '门店', '财务', '系统'] as const;

export interface NavGroup {
  title: string;
  items: PageDef[];
}

function collect(): PageDef[] {
  const modules = import.meta.glob<{ page: PageDef }>('./pages/*/index.ts', { eager: true });
  const pages = Object.entries(modules).map(([file, m]) => {
    if (!m.page) throw new Error(`${file} 没有导出 page`);
    if (!GROUPS.includes(m.page.group))
      throw new Error(`${file} 的菜单分组「${m.page.group}」不在 nav.ts 的 GROUPS 里`);
    return m.page;
  });
  const seen = new Set<string>();
  for (const p of pages) {
    if (seen.has(p.path)) throw new Error(`页面路径重复：${p.path}`);
    seen.add(p.path);
  }
  return pages;
}

export const PAGES = collect();

export const NAV: NavGroup[] = GROUPS.map((title) => ({
  title,
  items: PAGES.filter((p) => p.group === title).sort((a, b) => a.order - b.order),
})).filter((g) => g.items.length);

/** 店长拥有全部功能；店员只能看到登记了 clerk 的页面。 */
export const allowed = (page: PageDef, role: Role) => role === 'owner' || page.roles.includes(role);
