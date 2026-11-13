import { createContext, useContext } from 'react';
import type { MenuState } from '../api/menu';
import type { Me } from '../api/merchant';
import type { Board, OrderAction, ShopOrder } from '../api/shop';

export interface HomeState {
  me: Me;
  /** 店名（多门店时是商户名） */
  shop: string;
  owner: boolean;
  /** 今天的订单和汇总（api/shop.ts）；null 是第一次还没读到 */
  board: Board | null;
  /** 订单读不出来时的原因；读成功一次就清空 */
  boardError: string;
  /** 接单、备好、完成、取消；成功后列表里那一单换成接口返回的样子，失败抛出 ApiError */
  act: (order: ShopOrder, action: OrderAction, reason?: string) => Promise<ShopOrder>;
  /** 运营端下发的商户端服务菜单（D-139）：经营页、抽屉常用应用、我的、首页快捷按钮都按它显示 */
  menu: MenuState;
  /** 菜单没读出来时重试 */
  reloadMenu: () => void;
  openSettings: () => void;
}

export const HomeCtx = createContext<HomeState | null>(null);

export function useHome(): HomeState {
  const h = useContext(HomeCtx);
  if (!h) throw new Error('useHome 要在商户端外壳里用');
  return h;
}
