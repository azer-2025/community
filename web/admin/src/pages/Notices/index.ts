import { Megaphone } from 'lucide-react';
import type { PageDef } from '../../nav';
import Notices from './Notices';

export const page: PageDef = {
  path: '/notices',
  label: '通知与活动',
  icon: Megaphone,
  color: '#ff6b2c',
  roles: ['manager'],
  group: '居民服务',
  order: 20,
  component: Notices,
};
