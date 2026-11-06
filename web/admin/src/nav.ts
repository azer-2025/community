import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from './api/auth';

/**
 * 一个后台页面的登记信息。每个页面目录 `pages/<功能>/index.ts` 导出 `page`，
 * 这里自动收集，路由和左侧菜单都由它生成：新增页面只加目录，不改 App.tsx 和本文件。
 */
export interface PageDef {
  path: string;
  label: string;
  icon: LucideIcon;
  /** 菜单图标底色 */
  color: string;
  /** 能看到这个页面的角色；空数组 = 仅平台管理员。admin 能看到全部页面 */
  roles: Role[];
  /** 菜单分组，必须是下面 GROUPS 里的一个 */
  group: (typeof GROUPS)[number];
  /** 组内排序，小的在前 */
  order: number;
  component: ComponentType;
  /** 菜单上的数字角标：值班告警数、待接入会话数（由 shell/usePulse 轮询） */
  badge?: 'alerts' | 'handoffs';
  /** 这些角色登录后默认进入本页；没有登记的角色进概览 */
  home?: Role[];
}

/** 左侧菜单分组及顺序。新增分组时改这里（维护人 B）。 */
export const GROUPS = ['', '报修', '银发守护', '居民服务', '商户', '平台'] as const;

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

export const allowed = (page: PageDef, role: Role) => role === 'admin' || page.roles.includes(role);

/** 登录后默认进入的页面：看页面登记的 home（如值班员进告警、客服进坐席），没有就进概览。 */
export function homeFor(role: Role): string {
  return PAGES.find((p) => p.home?.includes(role))?.path ?? '/';
}
