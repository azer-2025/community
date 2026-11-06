import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from './api/enterprise';

/**
 * 企业端服务注册（A2-41，D-106）。每个服务目录 `services/<目录名>/manifest.ts` 导出 `service`，
 * 这里自动收集，左侧菜单和 /s/<目录名>/ 路由都由它生成：新加服务只建目录，不改本文件、App.tsx 和外壳。
 * 字段尽量和居民端 web/resident/src/services.ts 一致，多了 roles（哪些角色能看）和 children（子菜单）。
 */

/** 左侧菜单分组及顺序。新增分组时改这里（维护人 A）。 */
export const GROUPS = [
  { key: 'work', label: '企业服务' },
  { key: 'manage', label: '管理' },
] as const;

export type GroupKey = (typeof GROUPS)[number]['key'];

/** 子菜单的一项：地址是 /s/<目录名>/<path>，本服务的 routes 自己处理这些子路由 */
export interface ChildDef {
  /** 子路径，小写字母、数字、短横线，如 'profile' */
  path: string;
  /** 菜单上的名字（≤ 8 个字） */
  name: string;
  /** 不写 = 跟服务的 roles 一样 */
  roles?: Role[];
}

export interface ServiceDef {
  /** 菜单上的名字（≤ 8 个字） */
  name: string;
  /** lucide-react 图标 */
  icon: LucideIcon;
  /** 图标底色 */
  color: string;
  /** 菜单分组 */
  group: GroupKey;
  /** 组内排序，小的在前；用 10、20、30…，插在中间用 15、25 */
  order: number;
  /** 必须写成 `() => import('./routes')`，点进来才下载本服务的代码 */
  load: () => Promise<{ default: ComponentType }>;
  /** 能看到的角色；不写 = 管理员和成员都能看。直接打开没权限的地址也回首页 */
  roles?: Role[];
  /** 子菜单；有子菜单时点服务名展开，进第一个能看的子页面 */
  children?: ChildDef[];
  /** 负责人，菜单上不显示，看代码时知道找谁（如政策申报写 'B'） */
  owner?: 'A' | 'B';
}

export interface Service extends ServiceDef {
  /** 目录名，也是路由前缀 */
  dir: string;
  /** 本服务的入口地址 */
  path: string;
}

const DIR_RULE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAME_MAX = 8;
const ROLES: Role[] = ['admin', 'member'];

function checkRoles(where: string, roles: Role[] | undefined) {
  if (roles && (!roles.length || roles.some((r) => !ROLES.includes(r))))
    throw new Error(`${where} 的 roles 只能写 ${ROLES.join('、')}，且不能是空数组（都能看就不写）`);
}

function checkName(where: string, name: string) {
  if (!name || [...name.replace(/\s/g, '')].length > NAME_MAX)
    throw new Error(`${where} 的 name 要有，且不超过 ${NAME_MAX} 个字`);
}

function collect(): Service[] {
  const manifests = import.meta.glob<{ service?: ServiceDef }>('./services/*/manifest.ts', { eager: true });
  // 只取文件名、不加载：用来发现「有目录却没有 manifest.ts」的服务
  const files = Object.keys(import.meta.glob('./services/*/**/*.{ts,tsx}'));
  const dirOf = (file: string) => file.split('/')[2];

  for (const dir of new Set(files.map(dirOf))) {
    if (!manifests[`./services/${dir}/manifest.ts`]) throw new Error(`services/${dir}/ 里没有 manifest.ts`);
  }

  const list = Object.entries(manifests).map(([file, m]) => {
    const dir = dirOf(file);
    const where = `services/${dir}/manifest.ts`;
    if (!DIR_RULE.test(dir)) throw new Error(`services/${dir}/：目录名只能用小写字母、数字和短横线`);
    const s = m.service;
    if (!s) throw new Error(`${where} 没有导出 service`);
    if (!GROUPS.some((g) => g.key === s.group))
      throw new Error(`${where} 的分组「${s.group}」不在 services.ts 的 GROUPS 里`);
    checkName(where, s.name);
    if (typeof s.load !== 'function') throw new Error(`${where} 没有 load`);
    checkRoles(where, s.roles);
    const seen = new Set<string>();
    for (const c of s.children ?? []) {
      if (!DIR_RULE.test(c.path)) throw new Error(`${where} 的子菜单 path「${c.path}」只能用小写字母、数字和短横线`);
      if (seen.has(c.path)) throw new Error(`${where} 的子菜单 path「${c.path}」重复了`);
      seen.add(c.path);
      checkName(`${where} 的子菜单「${c.path}」`, c.name);
      checkRoles(`${where} 的子菜单「${c.path}」`, c.roles);
    }
    if (s.children && !s.children.length) throw new Error(`${where} 的 children 是空的：没有子菜单就不写`);
    return { ...s, dir, path: `/s/${dir}/` };
  });
  return list.sort((a, b) => a.order - b.order || a.dir.localeCompare(b.dir));
}

export const SERVICES = collect();

/** 这个角色能不能看：服务或子菜单没写 roles 就都能看 */
export const canSee = (item: { roles?: Role[] }, role: Role) => !item.roles || item.roles.includes(role);

/** 这个角色能看到的子菜单（子菜单没写 roles 就跟服务一样） */
export const visibleChildren = (s: Service, role: Role) => (s.children ?? []).filter((c) => canSee(c, role));

/** 这个角色能看到的服务，按分组排好，空组不出现 */
export function menuFor(role: Role) {
  const list = SERVICES.filter((s) => canSee(s, role) && (!s.children || visibleChildren(s, role).length));
  return GROUPS.map((g) => ({ ...g, items: list.filter((s) => s.group === g.key) })).filter((g) => g.items.length);
}
