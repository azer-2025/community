import { BookHeart } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 家族回忆录（A，D-132）：老人口述，AI 整理成文、配老照片，预览成书、申请印制。 */
export const service: ServiceDef = {
  name: '家族回忆录',
  icon: BookHeart,
  color: '#b5651d',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
