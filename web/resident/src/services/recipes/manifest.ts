import { CookingPot } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 营养菜谱（D-131）：按家人健康状况和冰箱食材排一周菜谱，采购清单去周边好店买
export const service: ServiceDef = {
  name: '营养菜谱',
  icon: CookingPot,
  color: '#3a9b6a',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
