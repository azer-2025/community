import { PackageOpen } from 'lucide-react';
import type { PageDef } from '../../nav';
import Station from './Station';

export const page: PageDef = {
  path: '/station',
  label: '驿站入库',
  icon: PackageOpen,
  color: '#ff9500',
  roles: ['station', 'manager'],
  group: '居民服务',
  order: 45,
  component: Station,
  home: ['station'],
};
