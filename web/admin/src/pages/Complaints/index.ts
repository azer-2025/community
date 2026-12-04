import { MessagesSquare } from 'lucide-react';
import type { PageDef } from '../../nav';
import Complaints from './Complaints';

export const page: PageDef = {
  path: '/complaints',
  label: '投诉建议',
  icon: MessagesSquare,
  roles: ['manager', 'supervisor', 'cs', 'duty'],
  group: '居民服务',
  order: 46,
  component: Complaints,
};
