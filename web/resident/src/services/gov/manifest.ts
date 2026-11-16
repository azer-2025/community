import { HandHeart } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 社区治理（D-147）：随手拍 / 一句话报事、社区公告、政策问答、志愿服务
export const service: ServiceDef = {
  name: '社区治理',
  icon: HandHeart,
  color: '#f0612a',
  group: 'community',
  order: 15,
  load: () => import('./routes'),
};
