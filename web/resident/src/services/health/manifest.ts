import { HeartPulse } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 名称、分组、顺序按 B1-32 首页宫格原型（D-102，docs/prototype/services/index.html 的 health）
export const service: ServiceDef = {
  name: 'AI 问诊',
  icon: HeartPulse,
  color: '#d1453b',
  group: 'elder',
  order: 20,
  load: () => import('./routes'),
};
