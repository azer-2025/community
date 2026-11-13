import { Smile } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 心理陪伴（D-134）：倾诉、PHQ-9 / GAD-7 测评、高风险转专业咨询师
export const service: ServiceDef = {
  name: '心理陪伴',
  icon: Smile,
  color: '#d6457a',
  group: 'family',
  order: 60,
  load: () => import('./routes'),
};
