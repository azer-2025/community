import { Package } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '我的快递',
  icon: Package,
  color: '#c76a00',
  group: 'family',
  order: 20,
  load: () => import('./routes'),
};
