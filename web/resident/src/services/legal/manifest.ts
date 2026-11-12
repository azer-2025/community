import { Scale } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 法律咨询（D-134）：选场景问答、文书起草、转人工律师
export const service: ServiceDef = {
  name: '法律咨询',
  icon: Scale,
  color: '#4f5bd5',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
