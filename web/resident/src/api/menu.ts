import { api } from './client';

/**
 * 服务菜单（D-139）：居民端显示哪些服务由运营后台「服务分发」按端开关，中台 GET /api/resident/menu 转发下来。
 * key 是服务的稳定编号（demo/ui.tsx 的 SERVICE_GROUPS），/s/<目录>/ 的服务就用目录名，报事报修 repair、快递驿站 parcels。
 * on=false 的不显示；items 里没提到的 key 照常显示。
 */
export interface MenuItem {
  key: string;
  on: boolean;
}

export interface ResidentMenu {
  items: MenuItem[];
}

export const getMenu = () => api<ResidentMenu>('/api/resident/menu');

/** 运营后台关掉的服务 key */
export const offKeys = (menu: ResidentMenu): Set<string> => new Set(menu.items.filter((i) => !i.on).map((i) => i.key));
