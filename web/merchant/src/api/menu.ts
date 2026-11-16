import { api } from './client';

/**
 * 服务菜单（D-139）：商户端显示哪些功能，由运营端「产品运营 → 服务分发」按小区决定，商户自己不开关。
 * 中台 GET /api/merchant/menu（backend/app/routers/menu.py）现取运营端；on 是 false 的功能入口不显示。
 */
export interface MenuItem {
  key: string;
  on: boolean;
}

/** off 是停发的服务 key；null 还在读；error 没读出来（不当成全开，页面上说原因、能重试） */
export type MenuState = { off: ReadonlySet<string> } | { error: string } | null;

export const getMenu = () => api<{ items: MenuItem[] }>('/api/merchant/menu');

export const offKeys = (m: { items: MenuItem[] }): ReadonlySet<string> =>
  new Set(m.items.filter((i) => !i.on).map((i) => i.key));

/** 这项服务现在能不能显示：菜单读回来了、运营端没停发 */
export const menuShows = (menu: MenuState, key: string): boolean => !!menu && 'off' in menu && !menu.off.has(key);
