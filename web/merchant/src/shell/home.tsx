import { createContext, useContext } from 'react';
import type { Me } from '../api/merchant';
import type { DemoData, OrderStatus } from './demo';
import type { SkillId, SkillState } from './skillset';

export interface HomeState {
  me: Me;
  /** 店名（多门店时是商户名） */
  shop: string;
  owner: boolean;
  /** 接单演示数据；null 是还在读本店商品 */
  demo: DemoData | null;
  /** 接单页里改过的订单状态（接单、备好、取消），只存在这次打开里 */
  setOrderStatus: (id: number, status: OrderStatus) => void;
  /** 技能包开关（技能页改，首页快捷按钮按它显示） */
  skills: SkillState;
  setSkill: (id: SkillId, on: boolean) => void;
  openSettings: () => void;
}

export const HomeCtx = createContext<HomeState | null>(null);

export function useHome(): HomeState {
  const h = useContext(HomeCtx);
  if (!h) throw new Error('useHome 要在商户端外壳里用');
  return h;
}
