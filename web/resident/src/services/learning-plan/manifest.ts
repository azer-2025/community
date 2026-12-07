import { Target } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '学习规划',
  icon: Target,
  color: '#3370ff',
  group: 'kids',
  order: 20,
  load: () => import('./routes'),
};
