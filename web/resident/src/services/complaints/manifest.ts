import { MessageSquareText } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '投诉建议',
  icon: MessageSquareText,
  color: '#3370ff',
  group: 'community',
  order: 25,
  load: () => import('./routes'),
};
