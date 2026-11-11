import { ClipboardList } from 'lucide-react';
import type { PageDef } from '../../nav';
import LifeOrders from './LifeOrders';

/** 生活服务订单（B4-36、B5-41、B4-35，D-216）：物业看本社区的上门服务单、处理转给物业的投诉、看分润记录 */
export const page: PageDef = {
  path: '/life-orders',
  label: '生活服务订单',
  icon: ClipboardList,
  roles: ['manager', 'cs'],
  group: '居民服务',
  order: 61,
  component: LifeOrders,
};
