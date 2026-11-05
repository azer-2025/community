import { Store } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '周边好店',
  icon: Store,
  color: '#2a8c8c',
  group: 'community',
  order: 20,
  load: () => import('./routes'),
};
