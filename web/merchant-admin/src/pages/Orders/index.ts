import { ClipboardList } from 'lucide-react';
import type { PageDef } from '../../nav';
import Orders from './Orders';

export const page: PageDef = {
  path: '/orders',
  label: '订单履约',
  icon: ClipboardList,
  roles: ['owner', 'clerk'],
  group: '订单',
  order: 10,
  component: Orders,
  badge: 'orders',
};
