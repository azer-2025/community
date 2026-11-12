import { Mic } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '口语陪练',
  icon: Mic,
  color: '#14a37f',
  group: 'kids',
  order: 20,
  kids: true,
  load: () => import('./routes'),
};
