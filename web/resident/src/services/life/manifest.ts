import { BrushCleaning } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '生活服务',
  icon: BrushCleaning,
  color: '#2f7fd1',
  group: 'family',
  order: 30,
  load: () => import('./routes'),
};
