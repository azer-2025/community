import { Images } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 名称、分组、顺序按 B1-32 首页宫格原型（D-101）
export const service: ServiceDef = {
  name: 'AI 相册',
  icon: Images,
  color: '#e07a3f',
  group: 'family',
  order: 40,
  load: () => import('./routes'),
};
