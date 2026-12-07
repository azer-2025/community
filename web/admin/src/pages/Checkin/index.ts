import { ScanLine } from 'lucide-react';
import type { PageDef } from '../../nav';
import Checkin from './Checkin';

export const page: PageDef = {
  path: '/checkin',
  label: '活动核销',
  icon: ScanLine,
  roles: ['manager'],
  group: '居民服务',
  order: 22,
  component: Checkin,
};
