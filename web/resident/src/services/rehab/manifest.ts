import { Activity } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 康复训练（A，D-133）：术后、中风、腰背、肩周的居家康复动作指导，打卡记进度，给康复师看
export const service: ServiceDef = {
  name: '康复训练',
  icon: Activity,
  color: '#5b7cfa',
  group: 'elder',
  order: 60,
  load: () => import('./routes'),
};
