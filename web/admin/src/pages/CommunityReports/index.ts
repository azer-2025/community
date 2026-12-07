import { Flag } from 'lucide-react';
import type { PageDef } from '../../nav';
import CommunityReports from './CommunityReports';

export const page: PageDef = {
  path: '/community-reports',
  label: '社区举报',
  icon: Flag,
  roles: ['manager'],
  group: '居民服务',
  order: 26,
  component: CommunityReports,
};
