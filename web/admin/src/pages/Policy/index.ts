import { Landmark } from 'lucide-react';
import type { PageDef } from '../../nav';
import Policy from './Policy';

export const page: PageDef = {
  path: '/policies',
  label: '政策库',
  icon: Landmark,
  color: '#5856d6',
  roles: ['manager'],
  group: '居民服务',
  order: 50,
  component: Policy,
};
