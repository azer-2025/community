import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from './api/merchant';

/**
 * 一个商户端页面的登记（docs/merchant.md 第 1、4 节）。每个页面目录 `pages/<功能>/index.ts` 导出 `page`，
 * 这里自动收集，路由和菜单都由它生成：新增页面只加目录，不改 App.tsx 和本文件。
 */
export interface PageDef {
  path: string;
  label: string;
  icon: LucideIcon;
  /** 能看到这个页面的角色：owner 店长、clerk 店员 */
  roles: Role[];
  /** 菜单里的顺序，小的在前 */
  order: number;
  /** true：手机上放进底部导航（加上「我的」最多 4 个）；其余放进「我的」页的列表。电脑上全部在左侧菜单 */
  tab?: boolean;
  component: ComponentType;
}

function collect(): PageDef[] {
  const modules = import.meta.glob<{ page: PageDef }>('./pages/*/index.ts', { eager: true });
  const pages = Object.entries(modules).map(([file, m]) => {
    if (!m.page) throw new Error(`${file} 没有导出 page`);
    return m.page;
  });
  const seen = new Set<string>();
  for (const p of pages) {
    if (seen.has(p.path)) throw new Error(`页面路径重复：${p.path}`);
    seen.add(p.path);
  }
  if (pages.filter((p) => p.tab).length > 3) throw new Error('底部导航最多 3 个页面（第 4 个是「我的」）');
  return pages.sort((a, b) => a.order - b.order);
}

export const PAGES = collect();

export const pagesFor = (role: Role) => PAGES.filter((p) => p.roles.includes(role));

/** 登录后默认进入的页面：能看到的第一个；一个都没有就进「我的」。 */
export const homeFor = (role: Role) => pagesFor(role)[0]?.path ?? '/mine';
