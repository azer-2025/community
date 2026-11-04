import { Users } from 'lucide-react';
import type { PageDef } from '../../nav';
import StaffPage from './Staff';

export const page: PageDef = {
  path: '/staff',
  label: '账号管理',
  icon: Users,
  color: '#8e8e93',
  roles: [],
  group: '平台',
  order: 20,
  component: StaffPage,
};
