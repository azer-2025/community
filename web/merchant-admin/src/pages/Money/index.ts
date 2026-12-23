import { Wallet } from 'lucide-react';
import type { PageDef } from '../../nav';
import Money from './Money';

export const page: PageDef = {
  path: '/money',
  label: '结算',
  icon: Wallet,
  roles: ['owner'],
  group: '财务',
  order: 10,
  component: Money,
};
