import { HeartPulse } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 银发守护（A，D-103、D-138）：老人一键呼救、每日报平安、外出暂停；家属看守护的老人、确认告警。 */
export const service: ServiceDef = {
  name: '银发守护',
  icon: HeartPulse,
  color: '#e5484d',
  group: 'elder',
  order: 10,
  load: () => import('./routes'),
};
