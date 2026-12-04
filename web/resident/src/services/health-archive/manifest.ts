import { FolderHeart } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '健康档案',
  icon: FolderHeart,
  color: '#3370ff',
  group: 'elder',
  order: 25,
  load: () => import('./routes'),
};
