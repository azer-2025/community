import { FileSpreadsheet } from 'lucide-react';
import type { PageDef } from '../../nav';
import Sales from './Sales';

export const page: PageDef = {
  path: '/sales',
  label: '销售数据',
  icon: FileSpreadsheet,
  roles: ['owner'],
  order: 40,
  component: Sales,
};
