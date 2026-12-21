import { BookHeart } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '绘本伴读',
  icon: BookHeart,
  color: '#8b5cf6',
  group: 'kids',
  order: 40,
  kids: false,
  load: () => import('./routes'),
};
