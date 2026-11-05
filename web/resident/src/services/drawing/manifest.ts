import { Palette } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: 'AI 绘画',
  icon: Palette,
  color: '#b4579a',
  group: 'family',
  order: 50,
  load: () => import('./routes'),
};
