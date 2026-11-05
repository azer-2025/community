import { Landmark } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '惠民政策',
  icon: Landmark,
  color: '#a2653a',
  group: 'community',
  order: 10,
  load: () => import('./routes'),
};
