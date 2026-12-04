import { MessagesSquare } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: 'AI会话',
  icon: MessagesSquare,
  color: '#3370ff',
  group: 'family',
  order: 15,
  load: () => import('./routes'),
};
