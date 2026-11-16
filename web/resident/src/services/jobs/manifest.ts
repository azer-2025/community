import { Briefcase } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '社区招聘',
  icon: Briefcase,
  color: '#0f8a6c',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
