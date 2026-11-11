import { Printer } from 'lucide-react';
import type { PageDef } from '../../nav';
import Prints from './Prints';

export const page: PageDef = {
  path: '/prints',
  label: '冲印订单',
  icon: Printer,
  roles: ['printer', 'station'],
  group: '居民服务',
  order: 46,
  component: Prints,
  home: ['printer'],
};
