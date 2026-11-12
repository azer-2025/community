import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

/**
 * 服务注册（docs/frontend.md 第 3、5 节）。每个服务目录 `services/<目录名>/manifest.ts` 导出 `service`，
 * 这里自动收集，/s/<目录名>/ 路由由它生成：新加服务只建目录，不改本文件和 App.tsx。
 * 居民首页（/r/demo/）的入口按居民要办的事另行排列，在 demo/ui.tsx 的 SERVICE_GROUPS 里加一项指向 `path`。
 */

/** 服务分组及顺序（#55）。新增分组时改这里（维护人 B）。 */
export const GROUPS = [
  { key: 'family', label: '家庭' },
  { key: 'elder', label: '银发健康' },
  { key: 'kids', label: '儿童' },
  { key: 'community', label: '社区' },
] as const;

export type GroupKey = (typeof GROUPS)[number]['key'];

export interface ServiceDef {
  /** 服务名，一行放得下（≤ 5 个字） */
  name: string;
  /** lucide-react 图标 */
  icon: LucideIcon;
  /** 图标底色 */
  color: string;
  /** 服务分组 */
  group: GroupKey;
  /** 组内排序，小的在前；用 10、20、30…，插在中间用 15、25 */
  order: number;
  /** 必须写成 `() => import('./routes')`，点进来才下载本服务的代码 */
  load: () => Promise<{ default: ComponentType }>;
  /** true = 儿童模式下能用；不写就不能用（docs/rules/children.md） */
  kids?: boolean;
  /** 本服务从第几版用户协议起加入（整数，D-017、D-200） */
  agreement?: number;
}

export interface Service extends ServiceDef {
  /** 目录名，也是路由前缀 */
  dir: string;
  /** 本服务的入口地址，跳转用 */
  path: string;
}

const DIR_RULE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAME_MAX = 5;

function collect(): Service[] {
  const manifests = import.meta.glob<{ service?: ServiceDef }>('./services/*/manifest.ts', { eager: true });
  // 只取文件名、不加载：用来发现「有目录却没有 manifest.ts」的服务
  const files = Object.keys(import.meta.glob('./services/*/*.{ts,tsx}'));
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
    if (!s.name || [...s.name.replace(/\s/g, '')].length > NAME_MAX)
      throw new Error(`${where} 的 name 要有，且不超过 ${NAME_MAX} 个字`);
    if (typeof s.load !== 'function') throw new Error(`${where} 没有 load`);
    if (s.agreement !== undefined && !Number.isInteger(s.agreement))
      throw new Error(`${where} 的 agreement 要是整数版本号`);
    return { ...s, dir, path: `/s/${dir}/` };
  });
  return list.sort((a, b) => a.order - b.order || a.dir.localeCompare(b.dir));
}

export const SERVICES = collect();
