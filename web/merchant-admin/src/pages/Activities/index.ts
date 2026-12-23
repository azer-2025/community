import { Megaphone } from 'lucide-react';
import type { PageDef } from '../../nav';
import Activities from './Activities';

export const page: PageDef = {
  path: '/activities',
  label: '活动管理',
  icon: Megaphone,
  roles: ['owner', 'clerk'],
  group: '营销',
  order: 10,
  component: Activities,
};
