import { PenLine } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '写作翻译',
  icon: PenLine,
  color: '#7a4fd6',
  group: 'family',
  order: 80,
  load: () => import('./routes'),
};
