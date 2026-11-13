import { createContext, useContext } from 'react';
import type { Me } from '../api/merchant';
import type { Board, OrderAction, ShopOrder } from '../api/shop';
import type { SkillId, SkillState } from './skillset';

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
  /** 技能包开关（技能页改，首页快捷按钮按它显示；存在中台，只有店长能改） */
  skills: SkillState;
  /** 改一个技能：先在页面上改，中台没存上就改回去并抛出 ApiError */
  setSkill: (id: SkillId, on: boolean) => Promise<void>;
  openSettings: () => void;
}

export const HomeCtx = createContext<HomeState | null>(null);

export function useHome(): HomeState {
  const h = useContext(HomeCtx);
  if (!h) throw new Error('useHome 要在商户端外壳里用');
  return h;
}
