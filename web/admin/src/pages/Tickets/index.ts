import { Wrench } from 'lucide-react';
import type { PageDef } from '../../nav';
import Tickets from './Tickets';

export const page: PageDef = {
  path: '/tickets',
  label: '工单看板',
  icon: Wrench,
  roles: ['manager', 'supervisor', 'duty', 'cs'],
  group: '报修',
  order: 10,
  component: Tickets,
};
