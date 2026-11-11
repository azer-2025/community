import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from './api/merchant';

/**
 * 一个商户端页面的登记（docs/merchant.md 第 1、4 节）。每个页面目录 `pages/<功能>/index.ts` 导出 `page`，
 * 这里自动收集，外壳把它们做成二级页（地址就是 path）：新增页面只加目录，不改 App.tsx 和本文件。
 * 从哪里点进去（经营页的分组、抽屉的常用应用）在 shell/ui.tsx 的 BIZ_GROUPS 里登记。
 */
export interface PageDef {
  path: string;
  label: string;
  icon: LucideIcon;
  /** 能看到这个页面的角色：owner 店长、clerk 店员 */
  roles: Role[];
  /** 菜单里的顺序，小的在前 */
  order: number;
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
  return pages.sort((a, b) => a.order - b.order);
}

export const PAGES = collect();

export const pagesFor = (role: Role) => PAGES.filter((p) => p.roles.includes(role));
