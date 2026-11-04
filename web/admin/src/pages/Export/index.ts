import { Download } from 'lucide-react';
import type { PageDef } from '../../nav';
import Export from './Export';

export const page: PageDef = {
  path: '/export',
  label: '数据导出',
  icon: Download,
  color: '#5e6b7a',
  roles: ['manager'],
  group: '居民服务',
  order: 40,
  component: Export,
};
