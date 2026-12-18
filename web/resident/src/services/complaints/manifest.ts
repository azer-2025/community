import { MessageSquareText } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 投诉建议：复用 /api/gov/reports 真实接口，1:1 对齐生活缴费纯白苹果风。 */
export const service: ServiceDef = {
  name: '投诉建议',
  icon: MessageSquareText,
  color: '#ea580c',
  group: 'community',
  order: 20,
  load: () => import('./routes'),
};
