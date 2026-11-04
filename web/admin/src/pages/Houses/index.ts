import { Building2 } from 'lucide-react';
import type { PageDef } from '../../nav';
import Houses from './Houses';

export const page: PageDef = {
  path: '/houses',
  label: '房屋与居民',
  icon: Building2,
  color: '#30b0c7',
  roles: ['manager'],
  group: '居民服务',
  order: 30,
  component: Houses,
};
