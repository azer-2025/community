import { Contact } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 证件照（A，D-132）：自拍生成各规格证件照、冲印版，职业形象照。 */
export const service: ServiceDef = {
  name: '证件照',
  icon: Contact,
  color: '#3370ff',
  group: 'family',
  order: 60,
  load: () => import('./routes'),
};
