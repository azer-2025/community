import { Megaphone } from 'lucide-react';
import type { PageDef } from '../../nav';
import Marketing from './Marketing';

export const page: PageDef = {
  path: '/marketing',
  label: '营销内容',
  icon: Megaphone,
  roles: ['owner'],
  order: 20,
  tab: true,
  component: Marketing,
};
