import { Store as StoreIcon } from 'lucide-react';
import type { PageDef } from '../../nav';
import Staff from './Staff';

export const page: PageDef = {
  path: '/staff',
  label: '门店与员工',
  icon: StoreIcon,
  roles: ['owner'],
  group: '门店',
  order: 10,
  component: Staff,
};
