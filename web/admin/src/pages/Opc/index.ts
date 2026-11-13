import { Hammer } from 'lucide-react';
import type { PageDef } from '../../nav';
import Opc from './Opc';

export const page: PageDef = {
  path: '/opc',
  label: '接单手艺人',
  icon: Hammer,
  roles: ['cs', 'manager'],
  group: '居民服务',
  order: 48,
  component: Opc,
};
