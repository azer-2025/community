import { BookOpen } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '成长伙伴',
  icon: BookOpen,
  color: '#3a6fd8',
  group: 'kids',
  order: 10,
  kids: true,
  load: () => import('./routes'),
};
