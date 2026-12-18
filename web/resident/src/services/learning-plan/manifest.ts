import { Target } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 学习规划：1:1 复刻 Pinned 图钉便签叠卡，组件材质对齐生活记账纯白苹果风。 */
export const service: ServiceDef = {
  name: '学习规划',
  icon: Target,
  color: '#111111',
  group: 'kids',
  order: 15,
  kids: true,
  load: () => import('./routes'),
};
