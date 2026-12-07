import { CalendarRange } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '家庭规划',
  icon: CalendarRange,
  color: '#5856d6',
  group: 'family',
  order: 20,
  load: () => import('./routes'),
};
