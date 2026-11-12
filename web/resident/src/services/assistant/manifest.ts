import { CalendarDays } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '私人助理',
  icon: CalendarDays,
  color: '#3370ff',
  group: 'family',
  order: 60,
  load: () => import('./routes'),
};
