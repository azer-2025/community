import { MapPinned } from 'lucide-react';
import type { PageDef } from '../../nav';
import Grid from './Grid';

export const page: PageDef = {
  path: '/grid',
  label: '网格走访',
  icon: MapPinned,
  roles: ['grid', 'manager'],
  group: '居民服务',
  order: 40,
  component: Grid,
  home: ['grid'],
};
