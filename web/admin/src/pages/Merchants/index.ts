import { Store } from 'lucide-react';
import type { PageDef } from '../../nav';
import Merchants from './Merchants';

export const page: PageDef = {
  path: '/merchants',
  label: '商户审核',
  icon: Store,
  color: '#ff9500',
  roles: ['manager'],
  group: '商户',
  order: 10,
  component: Merchants,
};
