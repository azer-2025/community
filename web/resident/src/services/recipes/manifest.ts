import { CookingPot } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 智能菜谱：本机按参与人排日、周、月菜单；原同户 AI 周菜谱独立保留。
export const service: ServiceDef = {
  name: '智能菜谱',
  icon: CookingPot,
  color: '#3a9b6a',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
