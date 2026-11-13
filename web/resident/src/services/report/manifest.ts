import { FileHeart } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 报告解读（A，D-133）：拍体检单、化验单，大白话解释指标，标出要复查的
export const service: ServiceDef = {
  name: '报告解读',
  icon: FileHeart,
  color: '#2f8f9d',
  group: 'elder',
  order: 50,
  load: () => import('./routes'),
};
