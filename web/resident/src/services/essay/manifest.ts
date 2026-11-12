import { PenLine } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '作文批改',
  icon: PenLine,
  color: '#e0702e',
  group: 'kids',
  order: 30,
  kids: true,
  load: () => import('./routes'),
};
