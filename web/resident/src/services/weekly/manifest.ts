import { ClipboardList } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 给家长看的（D-135）：不标 kids，儿童模式下不显示。 */
export const service: ServiceDef = {
  name: '学情周报',
  icon: ClipboardList,
  color: '#2f7fd8',
  group: 'kids',
  order: 50,
  load: () => import('./routes'),
};
