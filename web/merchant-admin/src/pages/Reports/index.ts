import { BarChart3 } from 'lucide-react';
import type { PageDef } from '../../nav';
import Reports from './Reports';

export const page: PageDef = {
  path: '/reports',
  label: '经营报告',
  icon: BarChart3,
  roles: ['owner', 'clerk'],
  group: '门店',
  order: 20,
  component: Reports,
};
