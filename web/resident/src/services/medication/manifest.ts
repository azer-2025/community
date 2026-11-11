import { Pill } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 名称、分组、顺序按 B1-32 首页宫格原型（D-108，docs/prototype/services/index.html 的 medication）
export const service: ServiceDef = {
  name: '用药提醒',
  icon: Pill,
  color: '#3a9b6a',
  group: 'elder',
  order: 30,
  load: () => import('./routes'),
};
