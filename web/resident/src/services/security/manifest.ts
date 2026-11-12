import { ShieldCheck } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '家庭安防',
  icon: ShieldCheck,
  color: '#4f5bd5',
  group: 'family',
  order: 45,
  load: () => import('./routes'),
};
