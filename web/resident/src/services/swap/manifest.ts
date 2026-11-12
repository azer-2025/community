import { Recycle } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 邻里闲置（A，D-132）：拍照识别估价、发布到社区闲置、我想要、面交自提。 */
export const service: ServiceDef = {
  name: '邻里闲置',
  icon: Recycle,
  color: '#2f9e6b',
  group: 'community',
  order: 40,
  load: () => import('./routes'),
};
