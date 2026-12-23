import { TicketPercent } from 'lucide-react';
import type { PageDef } from '../../nav';
import Coupons from './Coupons';

export const page: PageDef = {
  path: '/coupons',
  label: '优惠券',
  icon: TicketPercent,
  roles: ['owner', 'clerk'],
  group: '营销',
  order: 20,
  component: Coupons,
};
